import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import type { ConfiguracionGateway, ReservaRepository } from '../../reservas/application/ports';
import type { ContextoGateway, IdempotenciaGateway } from './contexto';
import {
  calcularOpcionesHold,
  construirResumen,
  validarAbierta,
  validarHold,
  validarPasajerosCompletos,
  validarVersion,
} from './contexto-helpers';
import { errorValidacion } from '../../reservas/domain/validadores';
import { politicaPublica } from '../../serializacion/serializers';

export interface ConfirmarResumenBody {
  version?: number;
  total_visto_usd?: string;
  acepta_politica?: boolean;
}

export class ConfirmarResumenUC {
  constructor(
    private readonly ctxGw: ContextoGateway,
    private readonly repo: ReservaRepository,
    private readonly idem: IdempotenciaGateway,
    private readonly stateMachine: ReservaStateMachine,
    private readonly config: ConfiguracionGateway,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(token: string, body: ConfirmarResumenBody, idem?: string) {
    const { reserva } = await this.stateMachine.resolverPorToken(token);

    // Idempotencia (spec §8.2): un reintento con la misma clave devuelve la
    // misma respuesta sin repetir la transición ni duplicar el hold.
    const previa = await this.respuestaIdempotente('confirmar_resumen', reserva.id, idem);
    if (previa) return previa;

    const ctx = await this.ctxGw.cargar(reserva.id);
    validarAbierta(ctx.reserva);
    await validarHold(ctx.reserva, this.stateMachine, this.config, this.reloj);
    validarVersion(ctx.reserva, body.version);

    // Re-valida el grupo: un pasajero agregado tras completar "Tu grupo"
    // queda como borrador y no puede llegar a la confirmación.
    const incompletos = validarPasajerosCompletos(ctx);
    if (incompletos.length > 0) {
      throw new DomainError(422, 'VALIDACION', 'Revisa los datos marcados antes de continuar.', incompletos.map((d) => ({ campo: d.campo, pasajero_ref: d.pasajero_ref, codigo: 'VALIDACION', mensaje: d.mensaje })));
    }

    if (!body.acepta_politica) {
      throw errorValidacion([{ campo: 'acepta_politica', mensaje: 'Marca la casilla para continuar.' }], 'Necesitamos que aceptes la política de cancelación.');
    }

    const resumen = await construirResumen(ctx, this.repo);
    const totalVisto = String(body.total_visto_usd ?? '').replace(',', '.');
    if (totalVisto && Math.abs(Number(totalVisto) - Number(resumen.total_usd)) > 0.004) {
      throw new DomainError(409, 'PRECIO_CAMBIO', 'El precio cambió. Revisa el total antes de confirmar.', [
        { campo: 'total', codigo: 'PRECIO_CAMBIO', mensaje: `El total ahora es $${resumen.total_usd}` },
      ]);
    }

    if (ctx.fecha.estado !== 'publicada') {
      throw new DomainError(409, 'FECHA_CERRADA', 'Esta salida ya no está disponible.');
    }
    const capacidad = ctx.fecha.cupos_total + (ctx.fecha.sobrecupo_autorizado ?? 0);
    const libres = capacidad - ctx.fecha.cupos_vendidos - ctx.fecha.cupos_retenidos;
    if (libres < ctx.pasajeros.length) {
      throw new DomainError(409, 'SIN_CUPO', 'Ya no hay cupos suficientes para tu grupo.');
    }

    // Cupos por opción para el hold.
    const opciones = calcularOpcionesHold(ctx);

    await this.stateMachine.transicionar(
      reserva.id,
      'confirmar_resumen',
      { tipo: 'cliente' },
      {
        datos: {
          cupo_pasajeros: ctx.pasajeros.length,
          cupo_opciones: opciones,
          calculo: resumen._calculo,
        },
      },
    );

    // Persistir totales y snapshot (autoridad del servidor). La versión ya
    // la incrementó `transicionar` (+1 exacto, sin doble bump).
    const r = await this.repo.buscarReserva(reserva.id);
    if (!r) throw DomainError.noEncontrado('Reserva');
    r.total_usd = String(resumen.total_usd);
    r.subtotal_usd = String(resumen.subtotal_usd);
    r.adicionales_usd = String(resumen.adicionales_usd);
    r.descuentos_usd = String(resumen.descuento_usd);
    r.desglose = resumen._calculo as Record<string, unknown>;
    r.politica_snapshot = ctx.politica ? politicaPublica(ctx.politica) : null;
    await this.repo.guardarReserva(r);

    const expira = r.expira_en ? new Date(r.expira_en).toISOString() : null;
    const respuesta: Record<string, unknown> = { total_usd: String(resumen.total_usd), expira_en: expira, version: r.version };
    await this.guardarRespuestaIdempotente('confirmar_resumen', reserva.id, idem, respuesta);
    return respuesta;
  }

  /** Devuelve la respuesta guardada para esa clave, o `null`. */
  private async respuestaIdempotente(
    endpoint: string,
    reservaId: string,
    clave: string | undefined,
  ): Promise<Record<string, unknown> | null> {
    if (!clave) return null;
    return this.idem.respuesta(this.claveIdempotencia(endpoint, reservaId, clave));
  }

  /** Guarda la respuesta de una acción exitosa (ignora carreras de pestañas). */
  private async guardarRespuestaIdempotente(
    endpoint: string,
    reservaId: string,
    clave: string | undefined,
    respuesta: Record<string, unknown>,
  ): Promise<void> {
    if (!clave) return;
    await this.idem.guardar(
      this.claveIdempotencia(endpoint, reservaId, clave),
      reservaId,
      endpoint,
      respuesta,
      this.reloj.ahora(),
    );
  }

  private claveIdempotencia(endpoint: string, reservaId: string, clave: string): string {
    return `${endpoint}|${reservaId}|${clave}`.slice(0, 128);
  }
}
