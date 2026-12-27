import { randomBytes } from 'crypto';
import { hashToken, nuevoTokenEnlace } from '../../../common/crypto.util';
import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import type { Reserva } from '../../../database/entities';
import {
  esEvento,
  estadoDestino,
  puedeTransicionar,
  type EventoReserva,
} from '../domain/reglas-estado';
import type { OpcionCupo } from '../../cupos/cupos.service';
import type {
  Actor,
  ConfiguracionGateway,
  ContextoTransicion,
  CupoGateway,
  HandleTx,
  OutboxPort,
  ReservaRepository,
  ReservaTxRepo,
  UnidadTrabajo,
} from './ports';

interface OperacionesTx {
  tx: HandleTx;
  repo: ReservaTxRepo;
}

type EfectoTransicion = (
  ops: OperacionesTx,
  reserva: Reserva,
  ctx: ContextoTransicion,
) => Promise<void>;

/**
 * Orquestación de transiciones sobre puertos (camino nuevo de CA-304):
 * mismas guardas y efectos que el motor legacy, sin typeorm ni Nest.
 */
export class MotorTransiciones {
  constructor(
    private readonly unidad: UnidadTrabajo,
    private readonly repo: ReservaRepository,
    private readonly cupos: CupoGateway,
    private readonly config: ConfiguracionGateway,
    private readonly outbox: OutboxPort,
    private readonly reloj: Reloj,
  ) {}

  private efectos: Record<EventoReserva, EfectoTransicion> = {
    iniciar_registro: async (ops, r, ctx) => {
        const ok = await this.cupos.retener(r.fecha_tour_id, r.id, 1, [], 'hold', ctx.requestId);
        if (ok) {
          r.cupo_estado = 'retenido';
          r.cupo_pasajeros = 1;
          r.cupo_opciones = [];
        }
        r.paso_registro = 'titular';
        r.expira_en = await this.ventanaInactividad();
        await ops.repo.guardarReserva(r);
    },
    guardar_paso: async (ops, r) => {
        r.ultima_actividad_en = this.reloj.ahora();
        r.expira_en = await this.ventanaInactividad();
        await ops.repo.guardarReserva(r);
    },
    confirmar_resumen: async (ops, r, ctx) => {
        // Toma el hold de cupos (D-03) — se ejecuta dentro de la tx.
        const n = Number(ctx.datos?.cupo_pasajeros ?? r.cupo_pasajeros ?? 1);
        const opciones = (ctx.datos?.cupo_opciones ?? r.cupo_opciones ?? []) as OpcionCupo[];
        const opcionesNuevas = opciones.filter(
          (op) => !(r.cupo_opciones ?? []).some((prev) => prev.campo_id === op.campo_id && prev.valor === op.valor),
        );
        if (r.cupo_estado === 'retenido') {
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
        await ops.repo.guardarReserva(r);
        await this.outbox.publicar(ops.tx, 'reserva.resumen_confirmado', { reserva_id: r.id });
    },
    reabrir_edicion: async (ops, r) => {
        await ops.repo.invalidarFirmas(r.id, this.reloj.ahora(), 'edicion_material');
        r.paso_registro = 'titular';
        r.resumen_confirmado_en = null;
        r.expira_en = await this.ventanaInactividad();
        await ops.repo.guardarReserva(r);
    },
    firmar: async (ops, r) => {
        if (r.cupo_estado === 'retenido') {
          r.cupo_estado = 'vendido';
          await this.cupos.vender(r.fecha_tour_id, r.cupo_pasajeros);
        }
        r.codigo = await this.asignarCodigo(ops.repo);
        r.verif_token = randomBytes(16).toString('base64url');
        r.expira_en = null;
        await ops.repo.guardarReserva(r);
        const voucher = await ops.repo.crearVoucher({
          reserva_id: r.id,
          version: 1,
          tipo: 'final',
          estado: 'generando',
          vigente: false,
        });
        await this.outbox.publicar(ops.tx, 'reserva.firmada', { reserva_id: r.id });
        await this.outbox.publicar(ops.tx, 'voucher.generar', { voucher_id: voucher.id, reserva_id: r.id });
        await this.outbox.publicar(ops.tx, 'reserva.confirmada', { reserva_id: r.id });
    },
    confirmar_pago: async (ops, r) => {
        if (r.cupo_estado === 'retenido') {
          r.cupo_estado = 'vendido';
          await this.cupos.vender(r.fecha_tour_id, r.cupo_pasajeros);
        }
        r.codigo = await this.asignarCodigo(ops.repo);
        r.verif_token = randomBytes(16).toString('base64url');
        r.expira_en = null;
        await ops.repo.guardarReserva(r);
        const voucher = await ops.repo.crearVoucher({
          reserva_id: r.id,
          version: 1,
          tipo: 'final',
          estado: 'generando',
          vigente: false,
        });
        await this.outbox.publicar(ops.tx, 'voucher.generar', { voucher_id: voucher.id, reserva_id: r.id });
        await this.outbox.publicar(ops.tx, 'reserva.confirmada', { reserva_id: r.id });
    },
    cancelar: async (ops, r, ctx) => {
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
        await ops.repo.revocarEnlaces(r.id, this.reloj.ahora());
        await ops.repo.guardarReserva(r);
        // Invalidar vouchers vigentes: el QR debe reportar la cancelación.
        await ops.repo.invalidarVouchers(r.id);
        await this.outbox.publicar(ops.tx, 'reserva.cancelada', { reserva_id: r.id });
    },
    expirar: async (ops, r) => {
        if (r.cupo_estado === 'retenido') {
          await this.cupos.liberar(r.fecha_tour_id, r.id, r.cupo_pasajeros, r.cupo_opciones, 'liberacion', undefined);
          r.cupo_estado = 'liberado';
        }
        r.expira_en = null;
        // El enlace NO se revoca aquí: su vigencia es independiente de la
        // reserva. Así el cliente puede reabrirlo después del vencimiento y
        // ver el estado real («tu reserva expiró») en vez de «enlace inválido».
        // La cancelación manual sí revoca los enlaces (ver transición cancelar).
        await ops.repo.guardarReserva(r);
    },
    reactivar: async (ops, r) => {
        r.expira_en = null;
        r.cupo_estado = 'ninguno';
        await ops.repo.guardarReserva(r);
    },
    completar: async (ops, r) => {
        await ops.repo.guardarReserva(r);
    },
  };

  async transicionar(
    reservaId: string,
    evento: EventoReserva,
    actor: Actor,
    ctx: ContextoTransicion = {},
  ): Promise<Reserva> {
    if (!esEvento(evento)) throw DomainError.transicionInvalida(`Evento desconocido: ${evento}`);

    return this.unidad.ejecutar(async (tx, repoTx) => {
      const reserva = await repoTx.buscarBloqueada(reservaId);
      if (!reserva) throw DomainError.noEncontrado('Reserva');

      if (!puedeTransicionar(reserva.estado, evento)) {
        throw DomainError.transicionInvalida(
          `No se puede ${evento} una reserva en estado ${reserva.estado}`,
        );
      }

      const desde = reserva.estado;
      const hacia = estadoDestino(evento);
      reserva.estado = hacia;
      reserva.version += 1;
      reserva.actualizado_en = this.reloj.ahora();
      reserva.ultima_actividad_en = this.reloj.ahora();

      await this.efectos[evento]({ tx, repo: repoTx }, reserva, ctx);

      await repoTx.registrarHistorial({
        reserva_id: reserva.id,
        desde,
        hasta: hacia,
        evento,
        actor_tipo: actor.tipo,
        actor_id: actor.id ?? null,
        motivo: ctx.motivo ?? null,
        request_id: ctx.requestId ?? null,
        creado_en: this.reloj.ahora(),
      });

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
    const reserva = await this.repo.buscarReserva(reservaId);
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    const horas = Math.max(
      vigenteHoras ?? (await this.enlaceVigenciaHoras()),
      await this.minimaVigenciaHoras(),
    );
    const { token, hash } = nuevoTokenEnlace();
    const enlace = await this.repo.crearEnlace({
      reserva_id: reservaId,
      token_hash: hash,
      estado: 'vigente',
      expira_en: new Date(this.reloj.ahora().getTime() + horas * 3600 * 1000),
      creado_por: usuarioId,
    });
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
    const enlace = await this.repo.buscarEnlacePorHash(hashToken(token));
    if (!enlace || enlace.estado === 'revocado') {
      throw DomainError.enlaceInvalido(await this.whatsappAgencia());
    }
    if (enlace.estado === 'vencido' || enlace.expira_en < this.reloj.ahora()) {
      enlace.estado = 'vencido';
      await this.repo.guardarEnlace(enlace);
      throw DomainError.enlaceVencido(await this.whatsappAgencia());
    }
    const reserva = await this.repo.buscarReserva(enlace.reserva_id);
    if (!reserva) throw DomainError.enlaceInvalido();
    return { enlace, reserva };
  }

  private async asignarCodigo(repoTx: ReservaTxRepo): Promise<string> {
    const anio = this.reloj.ahora().getFullYear();
    const n = await repoTx.siguienteCodigo(anio);
    return `VJ-${anio}-${String(n).padStart(5, '0')}`;
  }
}
