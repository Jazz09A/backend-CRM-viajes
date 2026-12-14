import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { randomBytes } from 'crypto';
import { hashToken, nuevoTokenEnlace } from '../../common/crypto.util';
import { ph } from '../../common/sql.util';
import { RELOJ, Reloj } from '../../common/reloj';
import {
  EnlaceReserva,
  OutboxEvento,
  Reserva,
  ReservaEstadoHistorial,
  Voucher,
} from '../../database/entities';
import { ActorTipo } from '../../database/entities/soporte.entities';
import { EstadoReserva } from '../../database/entities/reserva.entities';
import { DomainError } from '../../common/errors';
import { CuposService, OpcionCupo } from '../cupos/cupos.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';

export interface Actor {
  tipo: ActorTipo;
  id?: string | null;
}

export interface ContextoTransicion {
  requestId?: string;
  motivo?: string;
  datos?: Record<string, unknown>;
}

type EventoReserva =
  | 'iniciar_registro'
  | 'guardar_paso'
  | 'confirmar_resumen'
  | 'reabrir_edicion'
  | 'firmar'
  | 'cancelar'
  | 'expirar'
  | 'reactivar'
  | 'completar'
  | 'confirmar_pago';

interface Regla {
  desde: EstadoReserva[];
  hacia: EstadoReserva;
  /** Devuelve true si la transición es válida; lanza DomainError si no. */
  guarda?: (reserva: Reserva, ctx: ContextoTransicion) => boolean | Promise<boolean>;
  efectos?: (em: EntityManager, reserva: Reserva, ctx: ContextoTransicion) => Promise<void>;
}

/**
 * Regla de oro (spec 2.1): ningún controlador cambia `reserva.estado`.
 * Toda transición pasa por aquí: valida guardas, aplica efectos,
 * escribe historial y emite eventos al outbox — en una transacción.
 */
@Injectable()
export class ReservaStateMachine {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(EnlaceReserva) private readonly enlaces: Repository<EnlaceReserva>,
    @InjectRepository(ReservaEstadoHistorial) private readonly historial: Repository<ReservaEstadoHistorial>,
    private readonly cupos: CuposService,
    private readonly config: ConfiguracionService,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  private reglas: Record<EventoReserva, Regla> = {
    iniciar_registro: {
      desde: ['enlace_creado'],
      hacia: 'en_registro',
      efectos: async (em, r, ctx) => {
        // El cupo queda reservado desde que el cliente empieza: retiene el
        // del titular con la ventana de inactividad (corta). Si no hay
        // disponibilidad se continúa sin hold (el resumen lo validará).
        const ok = await this.cupos.retener(r.fecha_tour_id, r.id, 1, [], 'hold', ctx.requestId);
        if (ok) {
          r.cupo_estado = 'retenido';
          r.cupo_pasajeros = 1;
          r.cupo_opciones = [];
        }
        r.paso_registro = 'titular';
        r.expira_en = await this.ventanaInactividad();
        await em.save(Reserva, r);
      },
    },
    guardar_paso: {
      desde: ['en_registro'],
      hacia: 'en_registro',
      efectos: async (em, r) => {
        // La actividad del cliente refresca la ventana de inactividad.
        r.ultima_actividad_en = this.reloj.ahora();
        r.expira_en = await this.ventanaInactividad();
        await em.save(Reserva, r);
      },
    },
    confirmar_resumen: {
      desde: ['en_registro'],
      hacia: 'pendiente_firma',
      efectos: async (em, r, ctx) => {
        // Toma el hold de cupos (D-03) — se ejecuta dentro de la tx.
        const n = Number(ctx.datos?.cupo_pasajeros ?? r.cupo_pasajeros ?? 1);
        const opciones = (ctx.datos?.cupo_opciones ?? r.cupo_opciones ?? []) as OpcionCupo[];
        const opcionesNuevas = opciones.filter(
          (op) => !(r.cupo_opciones ?? []).some((prev) => prev.campo_id === op.campo_id && prev.valor === op.valor),
        );
        if (r.cupo_estado === 'retenido') {
          // El hold ya está (se tomó al iniciar el registro): se ajusta al
          // tamaño del grupo y se agregan los cupos por opción nuevos.
          const diff = n - (r.cupo_pasajeros ?? 0);
          if (diff > 0) {
            const okExtra = await this.cupos.retener(
              r.fecha_tour_id,
              r.id,
              diff,
              opcionesNuevas,
              'ajuste_hold',
              ctx.requestId,
            );
            if (!okExtra) {
              throw DomainError.validacion('No hay cupo disponible para esta fecha', [
                { campo: 'cupos', codigo: 'SIN_CUPO', mensaje: 'Sin cupo disponible' },
              ]);
            }
          } else {
            if (diff < 0) await this.cupos.liberar(r.fecha_tour_id, r.id, -diff, [], 'liberacion');
            if (opcionesNuevas.length) {
              const okOp = await this.cupos.retener(
                r.fecha_tour_id,
                r.id,
                0,
                opcionesNuevas,
                'ajuste_hold',
                ctx.requestId,
              );
              if (!okOp) {
                throw DomainError.validacion('No hay cupo disponible para esta fecha', [
                  { campo: 'cupos', codigo: 'SIN_CUPO', mensaje: 'Sin cupo disponible' },
                ]);
              }
            }
          }
        } else {
          const ok = await this.cupos.retener(r.fecha_tour_id, r.id, n, opciones, 'hold', ctx.requestId);
          if (!ok) {
            throw DomainError.validacion('No hay cupo disponible para esta fecha', [
              { campo: 'cupos', codigo: 'SIN_CUPO', mensaje: 'Sin cupo disponible' },
            ]);
          }
          r.cupo_estado = 'retenido';
        }
        const holdHoras = await this.numeroConfig('hold_horas', 24);
        r.cupo_pasajeros = n;
        r.cupo_opciones = opciones;
        r.resumen_confirmado_en = this.reloj.ahora();
        r.expira_en = new Date(this.reloj.ahora().getTime() + holdHoras * 3600 * 1000);
        r.paso_registro = null;
        await em.save(Reserva, r);
        await this.outbox(em, 'reserva.resumen_confirmado', { reserva_id: r.id });
      },
    },
    reabrir_edicion: {
      desde: ['pendiente_firma', 'pendiente_pago'],
      hacia: 'en_registro',
      efectos: async (em, r) => {
        // Invalida la firma vigente (T4); el hold se conserva y el plazo
        // vuelve a la ventana de inactividad mientras edita.
        const d = this.ds.options.type as string;
        const bitF = (v: boolean) => (d === 'postgres' ? v : v ? 1 : 0);
        await em.query(
          `UPDATE firma SET vigente = ${ph(d, 0)}, invalidada_en = ${ph(d, 1)}, invalidada_motivo = ${ph(d, 2)} WHERE reserva_id = ${ph(d, 3)} AND vigente = ${ph(d, 4)}`,
          [bitF(false), this.reloj.ahora().toISOString(), 'edicion_material', r.id, bitF(true)],
        );
        r.paso_registro = 'titular';
        r.resumen_confirmado_en = null;
        r.expira_en = await this.ventanaInactividad();
        await em.save(Reserva, r);
      },
    },
    firmar: {
      desde: ['pendiente_firma'],
      hacia: 'confirmada',
      efectos: async (em, r) => {
        // El registro termina al firmar: no hay paso de pago en el flujo del
        // cliente (el pago se registra al crear el enlace). Igual que
        // `confirmar_pago`: hold → venta + código + voucher.
        if (r.cupo_estado === 'retenido') {
          r.cupo_estado = 'vendido';
          await this.cupos.vender(r.fecha_tour_id, r.cupo_pasajeros);
        }
        r.codigo = await this.asignarCodigo(em, r);
        r.verif_token = randomBytes(16).toString('base64url');
        r.expira_en = null;
        await em.save(Reserva, r);
        const voucher = await em.save(
          Voucher,
          em.create(Voucher, {
            reserva_id: r.id,
            version: 1,
            tipo: 'final',
            estado: 'generando',
            vigente: false,
          }),
        );
        await this.outbox(em, 'reserva.firmada', { reserva_id: r.id });
        await this.outbox(em, 'voucher.generar', { voucher_id: voucher.id, reserva_id: r.id });
        await this.outbox(em, 'reserva.confirmada', { reserva_id: r.id });
      },
    },
    confirmar_pago: {
      desde: ['pendiente_pago'],
      hacia: 'confirmada',
      efectos: async (em, r) => {
        // Hold → venta + código VJ-AAAA-NNNNN (D-01) + voucher.
        if (r.cupo_estado === 'retenido') {
          r.cupo_estado = 'vendido';
          await this.cupos.vender(r.fecha_tour_id, r.cupo_pasajeros);
        }
        r.codigo = await this.asignarCodigo(em, r);
        r.verif_token = randomBytes(16).toString('base64url');
        r.expira_en = null;
        await em.save(Reserva, r);
        const voucher = await em.save(
          Voucher,
          em.create(Voucher, {
            reserva_id: r.id,
            version: 1,
            tipo: 'final',
            estado: 'generando',
            vigente: false,
          }),
        );
        await this.outbox(em, 'voucher.generar', { voucher_id: voucher.id, reserva_id: r.id });
        await this.outbox(em, 'reserva.confirmada', { reserva_id: r.id });
      },
    },
    cancelar: {
      desde: ['enlace_creado', 'en_registro', 'pendiente_firma', 'pendiente_pago', 'confirmada'],
      hacia: 'cancelada',
      efectos: async (em, r, ctx) => {
        if (r.cupo_estado === 'retenido' || r.cupo_estado === 'vendido') {
          await this.cupos.liberar(
            r.fecha_tour_id,
            r.id,
            r.cupo_pasajeros,
            r.cupo_opciones,
            'liberacion',
            undefined,
            r.cupo_estado === 'vendido',
          );
          r.cupo_estado = 'liberado';
        }
        r.cancelada_en = this.reloj.ahora();
        r.cancelacion_origen = (ctx.datos?.origen as never) ?? 'agencia';
        r.cancelacion_motivo = ctx.motivo ?? null;
        r.expira_en = null;
        // Revocar enlaces vigentes.
        const d = this.ds.options.type as string;
        await em.query(
          `UPDATE enlace_reserva SET estado = ${ph(d, 0)}, revocado_en = ${ph(d, 1)} WHERE reserva_id = ${ph(d, 2)} AND estado IN (${ph(d, 3)}, ${ph(d, 4)})`,
          ['revocado', this.reloj.ahora().toISOString(), r.id, 'vigente', 'usado'],
        );
        await em.save(Reserva, r);
        // Invalidar vouchers vigentes: el QR debe reportar la cancelación.
        const dV = this.ds.options.type as string;
        const bit = (v: boolean) => (dV === 'postgres' ? v : v ? 1 : 0);
        await em.query(
          `UPDATE voucher SET vigente = ${ph(dV, 0)}, estado = ${ph(dV, 1)} WHERE reserva_id = ${ph(dV, 2)} AND vigente = ${ph(dV, 3)}`,
          [bit(false), 'invalidado', r.id, bit(true)],
        );
        await this.outbox(em, 'reserva.cancelada', { reserva_id: r.id });
      },
    },
    expirar: {
      desde: ['enlace_creado', 'en_registro', 'pendiente_firma', 'pendiente_pago'],
      hacia: 'expirada',
      efectos: async (em, r) => {
        if (r.cupo_estado === 'retenido') {
          await this.cupos.liberar(r.fecha_tour_id, r.id, r.cupo_pasajeros, r.cupo_opciones, 'liberacion', undefined);
          r.cupo_estado = 'liberado';
        }
        r.expira_en = null;
        // El enlace NO se revoca aquí: su vigencia es independiente de la
        // reserva. Así el cliente puede reabrirlo después del vencimiento y
        // ver el estado real («tu reserva expiró») en vez de «enlace inválido».
        // La cancelación manual sí revoca los enlaces (ver transición cancelar).
        await em.save(Reserva, r);
      },
    },
    reactivar: {
      desde: ['expirada'],
      hacia: 'enlace_creado',
      efectos: async (em, r) => {
        r.expira_en = null;
        r.cupo_estado = 'ninguno';
        await em.save(Reserva, r);
      },
    },
    completar: {
      desde: ['confirmada'],
      hacia: 'completada',
      efectos: async (em, r) => {
        await em.save(Reserva, r);
      },
    },
  };

  /**
   * Ejecuta una transición de estado dentro de una transacción.
   * Lanza DomainError(TRANSICION_INVALIDA) si el estado actual no permite el evento.
   */
  async transicionar(
    reservaId: string,
    evento: EventoReserva,
    actor: Actor,
    ctx: ContextoTransicion = {},
  ): Promise<Reserva> {
    const regla = this.reglas[evento];
    if (!regla) throw DomainError.transicionInvalida(`Evento desconocido: ${evento}`);

    return this.ds.transaction(async (em) => {
      const reserva = await em.findOne(Reserva, {
        where: { id: reservaId },
        // SQLite no soporta FOR UPDATE; la atomicidad la da la transacción.
        lock: this.ds.options.type === 'postgres' ? { mode: 'pessimistic_write' } : undefined,
      });
      if (!reserva) throw DomainError.noEncontrado('Reserva');

      if (!regla.desde.includes(reserva.estado)) {
        throw DomainError.transicionInvalida(
          `No se puede ${evento} una reserva en estado ${reserva.estado}`,
        );
      }
      if (regla.guarda && !(await regla.guarda(reserva, ctx))) {
        throw DomainError.transicionInvalida('Condición de transición no cumplida');
      }

      const desde = reserva.estado;
      const hacia = regla.hacia;
      reserva.estado = hacia;
      reserva.version += 1;
      reserva.actualizado_en = this.reloj.ahora();
      reserva.ultima_actividad_en = this.reloj.ahora();

      if (regla.efectos) await regla.efectos(em, reserva, ctx);
      else await em.save(Reserva, reserva);

      await em.save(ReservaEstadoHistorial, {
        reserva_id: reserva.id,
        desde,
        hasta: hacia,
        evento,
        actor_tipo: actor.tipo,
        actor_id: actor.id ?? null,
        motivo: ctx.motivo ?? null,
        request_id: ctx.requestId ?? null,
        creado_en: this.reloj.ahora(),
      } as ReservaEstadoHistorial);

      return reserva;
    });
  }

  /**
   * Ventana de inactividad del registro (config `minutos_inactividad`): el
   * plazo corto con el que el cupo queda reservado mientras el cliente llena
   * el formulario. Cada actividad la refresca.
   */
  async ventanaInactividad(): Promise<Date> {
    const minutos = await this.numeroConfig('minutos_inactividad', 30);
    return new Date(this.reloj.ahora().getTime() + minutos * 60_000);
  }

  /** Lee una clave numérica de configuración y cae al valor seguro si es inválida. */
  private async numeroConfig(clave: string, defecto: number): Promise<number> {
    try {
      const valor = Number(await this.config.obtener(clave));
      return Number.isFinite(valor) && valor > 0 ? valor : defecto;
    } catch {
      return defecto;
    }
  }

  /**
   * Vigencia efectiva del enlace. Prefiere la clave nueva persistida y cae a
   * la antigua para instalaciones que todavía no la tienen. Nunca queda por
   * debajo del hold ni de la ventana de inactividad.
   */
  private async enlaceVigenciaHoras(): Promise<number> {
    let configurada: number | undefined;
    try {
      const nueva = Number(await this.config.obtenerOpcional('enlace_vigencia_horas'));
      if (Number.isFinite(nueva) && nueva > 0) {
        configurada = nueva;
      } else {
        const vieja = Number(await this.config.obtenerOpcional('enlace_vigencia_h'));
        if (Number.isFinite(vieja) && vieja > 0) configurada = vieja;
      }
    } catch {
      configurada = undefined;
    }
    return Math.max(configurada ?? 72, await this.minimaVigenciaHoras());
  }

  /** El enlace debe durar al menos una hora más que la ventana más larga. */
  private async minimaVigenciaHoras(): Promise<number> {
    const hold = await this.numeroConfig('hold_horas', 24);
    const minutos = await this.numeroConfig('minutos_inactividad', 30);
    return Math.max(hold + 1, Math.ceil(minutos / 60) + 1);
  }

  /**
   * Ajusta el hold al tamaño real del grupo (crece o decrece), con control de
   * disponibilidad. Lanza `SIN_CUPO` si no alcanza para crecer.
   */
  async ajustarHold(reserva: Reserva, total: number, requestId?: string): Promise<void> {
    if (reserva.cupo_estado !== 'retenido' || reserva.fecha_tour_id == null) return;
    const diff = total - (reserva.cupo_pasajeros ?? 0);
    if (diff === 0) return;
    if (diff > 0) {
      const ok = await this.cupos.retener(reserva.fecha_tour_id, reserva.id, diff, [], 'ajuste_hold', requestId);
      if (!ok) {
        throw DomainError.validacion('No hay cupo disponible para esta fecha', [
          { campo: 'cupos', codigo: 'SIN_CUPO', mensaje: 'Sin cupo disponible' },
        ]);
      }
    } else {
      await this.cupos.liberar(reserva.fecha_tour_id, reserva.id, -diff, [], 'liberacion');
    }
    reserva.cupo_pasajeros = total;
  }

  /** Genera enlace de acceso para una reserva (token en claro solo una vez). */
  async crearEnlace(reservaId: string, usuarioId: string, vigenteHoras?: number) {
    const reserva = await this.reservas.findOne({ where: { id: reservaId } });
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    const horas = Math.max(
      vigenteHoras ?? (await this.enlaceVigenciaHoras()),
      await this.minimaVigenciaHoras(),
    );
    const { token, hash } = nuevoTokenEnlace();
    const enlace = await this.enlaces.save(
      this.enlaces.create({
        reserva_id: reservaId,
        token_hash: hash,
        estado: 'vigente',
        expira_en: new Date(this.reloj.ahora().getTime() + horas * 3600 * 1000),
        creado_por: usuarioId,
      }),
    );
    return { enlace, token };
  }

  /** WhatsApp configurado, con compatibilidad para la clave antigua. */
  private async whatsappAgencia(): Promise<string | undefined> {
    try {
      const nueva = await this.config.obtenerOpcional('whatsapp_agencia');
      if (typeof nueva === 'string' && nueva.trim()) return nueva.trim();
      const vieja = await this.config.obtenerOpcional('agencia_whatsapp');
      return typeof vieja === 'string' && vieja.trim() ? vieja.trim() : undefined;
    } catch {
      return undefined;
    }
  }

  /** Resuelve el token del cliente → reserva (sin exponer IDs, spec 7). */
  async resolverPorToken(token: string) {
    const enlace = await this.enlaces.findOne({ where: { token_hash: hashToken(token) } });
    if (!enlace || enlace.estado === 'revocado') {
      throw DomainError.enlaceInvalido(await this.whatsappAgencia());
    }
    if (enlace.estado === 'vencido' || enlace.expira_en < this.reloj.ahora()) {
      enlace.estado = 'vencido';
      await this.enlaces.save(enlace);
      throw DomainError.enlaceVencido(await this.whatsappAgencia());
    }
    const reserva = await this.reservas.findOne({ where: { id: enlace.reserva_id } });
    if (!reserva) throw DomainError.enlaceInvalido();
    return { enlace, reserva };
  }

  private async asignarCodigo(em: EntityManager, _reserva: Reserva): Promise<string> {
    const anio = this.reloj.ahora().getFullYear();
    const d = this.ds.options.type as string;
    // Contador por año bloqueado dentro de la transacción (D-01).
    await em.query(
      `INSERT INTO contador_codigo (anio, ultimo) VALUES (${ph(d, 0)}, 0)
       ON CONFLICT(anio) DO NOTHING`,
      [anio],
    );
    const res = await em.query(
      `UPDATE contador_codigo SET ultimo = ultimo + 1 WHERE anio = ${ph(d, 0)} RETURNING ultimo`,
      [anio],
    );
    const fila = (Array.isArray(res) ? res[0] : res) as { ultimo?: number } | undefined;
    const ultimo = Array.isArray(fila) ? fila[0]?.ultimo : fila?.ultimo;
    const n = typeof ultimo === 'number' ? ultimo : Number(ultimo ?? 1);
    return `VJ-${anio}-${String(n).padStart(5, '0')}`;
  }

  private async outbox(em: EntityManager, tipo: string, payload: Record<string, unknown>) {
    await em.save(OutboxEvento, {
      tipo,
      payload,
      estado: 'pendiente',
      intentos: 0,
      proximo_intento: this.reloj.ahora(),
      creado_en: this.reloj.ahora(),
    } as OutboxEvento);
  }
}
