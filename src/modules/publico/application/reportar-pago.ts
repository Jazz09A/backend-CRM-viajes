import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import type { ConfiguracionGateway } from '../../reservas/application/ports';
import type { ArchivoGateway, PagoGateway } from './ports';
import type { ContextoFlujo, ContextoGateway } from './contexto';
import { validarAbierta, validarHold } from './contexto-helpers';
import { errorValidacion } from '../../reservas/domain/validadores';

export class ReportarPagoUC {
  constructor(
    private readonly ctxGw: ContextoGateway,
    private readonly stateMachine: ReservaStateMachine,
    private readonly config: ConfiguracionGateway,
    private readonly archivos: ArchivoGateway,
    private readonly pagos: PagoGateway,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(token: string, body: Record<string, unknown>, _idem?: string) {
    const { reserva } = await this.stateMachine.resolverPorToken(token);
    const ctx = await this.ctxGw.cargar(reserva.id);
    validarAbierta(ctx.reserva);
    await validarHold(ctx.reserva, this.stateMachine, this.config, this.reloj);
    this.validarReportePagoCliente(ctx);

    const metodoClave = String(body.metodo_clave ?? body.metodo ?? '');
    const metodo = await this.pagos.buscarMetodoActivo(metodoClave);
    if (!metodo) throw DomainError.noEncontrado('Método de pago');

    const montoReportado = String(body.monto ?? '0');
    const moneda = String(body.moneda ?? 'USD');
    const tasa = moneda === 'VES' ? Number(ctx.tasa?.tasa ?? 0) : 1;
    const total = Number(ctx.reserva.total_usd ?? 0);
    const montoNum = Number(montoReportado);
    const montoUsd = moneda === 'VES' && tasa > 0 ? montoNum / tasa : moneda === 'USDT' ? montoNum : montoNum;
    if (total > 0 && moneda === 'USD' && montoUsd > total * 2) {
      throw errorValidacion([{ campo: 'monto', mensaje: 'Revisa el monto; parece demasiado alto.' }], 'Revisa el monto; parece demasiado alto.');
    }

    // Comprobante inline (preview base64) → archivo + metadatos en campos_extra.
    let comprobanteArchivoId: string | null = null;
    const extra: Record<string, unknown> = { ...(body.campos_extra as Record<string, unknown> ?? {}) };
    const compB64 = body.comprobante_archivo_id ? null : (body.comprobante_preview as string | undefined);
    if (compB64 || body.comprobante_nombre) {
      if (compB64) {
        comprobanteArchivoId = await this.guardarArchivo(
          reserva.id,
          'comprobante',
          String(compB64),
          String(body.comprobante_tipo ?? 'image/png'),
        );
      }
      extra._comprobante = {
        nombre: String(body.comprobante_nombre ?? 'comprobante'),
        tipo: String(body.comprobante_tipo ?? 'image/png'),
        tamano: Number(body.comprobante_tamano ?? 0),
        ...(compB64 ? { preview: String(compB64).slice(0, 200000) } : {}),
      };
    }

    const referencia = body.referencia ? String(body.referencia) : null;
    const referenciaNorm = referencia ? referencia.toUpperCase().replace(/[^A-Z0-9]/g, '') : null;

    // Anti-duplicado: mismo método + referencia normalizada en otra reserva.
    let duplicadoDe: string | null = null;
    if (referenciaNorm) {
      const dup = await this.pagos.buscarPagoDuplicado(metodoClave, referenciaNorm, reserva.id);
      duplicadoDe = dup?.id ?? null;
    }

    const esperado = ctx.reserva.total_usd ?? '0.00';
    const guardado = await this.pagos.crearPago({
      reserva_id: reserva.id,
      metodo_id: metodo.id,
      origen: 'cliente',
      estado: 'reportado',
      monto_reportado: montoReportado,
      monto: montoReportado,
      moneda: moneda as 'USD' | 'VES' | 'USDT',
      tasa: tasa ? tasa.toFixed(4) : '1',
      monto_usd_equivalente: montoUsd.toFixed(2),
      esperado_usd: String(esperado),
      fecha_pago: String(body.fecha_pago ?? this.reloj.ahora().toISOString().slice(0, 10)),
      referencia,
      referencia_norm: referenciaNorm,
      comprobante_archivo_id: comprobanteArchivoId,
      campos_extra: extra,
      duplicado_de_pago_id: duplicadoDe,
    });

    // El pago del cliente es un acuse: queda `reportado` sin cambiar el estado
    // de la reserva ni congelar el hold. La agencia confirma la reserva cuando
    // le corresponde y registra el pago definitivo desde el panel.
    await this.pagos.recalcularEstadoPago(reserva.id);
    // Comprobante de acuse (mejor esfuerzo: si falla, se regenera al descargar).
    try {
      await this.pagos.generarComprobanteEnSegundoPlano(guardado.id);
    } catch {
      // El pago ya quedó reportado; el recibo se regenera al descargarlo.
    }
    return { pago_id: guardado.id };
  }

  /** Reporte de pago desde el cliente: desactivable (flag `reporte_pago_cliente`). */
  private validarReportePagoCliente(ctx: ContextoFlujo) {
    if (ctx.config.get('reporte_pago_cliente') !== true) {
      throw new DomainError(
        403,
        'PAGO_CLIENTE_DESACTIVADO',
        'El reporte de pago por el formulario está desactivado. La agencia se pondrá en contacto contigo para coordinar el pago.',
      );
    }
  }

  private async guardarArchivo(
    reservaId: string,
    proposito: string,
    dataUrlOBase64: string,
    mime: string,
  ): Promise<string> {
    const base64 = dataUrlOBase64.includes(',') ? dataUrlOBase64.split(',')[1] : dataUrlOBase64;
    const buffer = Buffer.from(base64, 'base64');
    const nombreOriginal = `${proposito}-${reservaId}-${this.reloj.ahora().getTime()}.bin`;
    return this.archivos.subir(buffer, nombreOriginal, mime, proposito, reservaId);
  }
}
