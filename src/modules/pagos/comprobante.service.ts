import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  FechaTour,
  MetodoPago,
  Pago,
  Pasajero,
  Reserva,
  Tour,
} from '../../database/entities';
import { DomainError } from '../../common/errors';
import { ArchivosService } from '../archivos/archivos.service';
import { ConfiguracionService } from '../configuracion/configuracion.service';
import { resumenPagoReserva } from '../reservas/domain/precio';
import { VoucherPdfService } from '../vouchers/voucher-pdf.service';
import { LOGO_ESCAPATE_DATA_URL } from '../vouchers/logo-escapate';
import {
  ComprobanteData,
  EstadoComprobante,
  generarHtmlComprobante,
} from './comprobante-template';

/** Etiquetas legibles de los métodos de pago (el panel usa las mismas). */
const ETIQUETA_METODO: Record<string, string> = {
  transferencia: 'Transferencia bancaria',
  pago_movil: 'Pago Móvil',
  zelle: 'Zelle',
  efectivo: 'Efectivo',
  binance: 'Binance',
};

const TOLERANCIA = 0.005;

const num = (valor: unknown): number => Number(valor ?? 0);

/** `2026-12-01` o ISO completo → `01/12/2026`. */
function fechaCorta(valor?: string | Date | null): string {
  if (!valor) return '';
  const fecha = typeof valor === 'string' ? new Date(`${valor.length === 10 ? `${valor}T00:00:00` : valor}`) : valor;
  if (Number.isNaN(fecha.getTime())) return String(valor);
  return fecha.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/**
 * Comprobantes de pago (PDF) que se entregan al cliente por cada abono.
 *
 * Se generan al registrar el pago (mejor esfuerzo: si Chromium falla, el pago
 * queda guardado y el comprobante se regenera cuando alguien lo descarga).
 * Cada pago guarda su `recibo_archivo_id`; el endpoint de descarga genera el
 * PDF en diferido si aún no existe o si el archivo desapareció del storage.
 */
@Injectable()
export class ComprobanteService {
  private readonly logger = new Logger(ComprobanteService.name);

  constructor(
    @InjectRepository(Pago) private readonly pagos: Repository<Pago>,
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(Pasajero) private readonly pasajeros: Repository<Pasajero>,
    @InjectRepository(MetodoPago) private readonly metodos: Repository<MetodoPago>,
    @InjectRepository(FechaTour) private readonly fechas: Repository<FechaTour>,
    @InjectRepository(Tour) private readonly tours: Repository<Tour>,
    private readonly config: ConfiguracionService,
    private readonly archivos: ArchivosService,
    private readonly pdf: VoucherPdfService,
  ) {}

  /**
   * Asegura que el pago tenga su comprobante y devuelve el `archivo_id`.
   * Reutiliza el existente cuando el PDF sigue en el storage.
   */
  async asegurarRecibo(pagoId: string): Promise<string> {
    const pago = await this.pagos.findOne({ where: { id: pagoId } });
    if (!pago) throw DomainError.noEncontrado('Pago');

    if (pago.recibo_archivo_id && (await this.archivos.existe(pago.recibo_archivo_id))) {
      return pago.recibo_archivo_id;
    }

    const datos = await this.datosComprobante(pago);
    const html = generarHtmlComprobante(datos);
    const buffer = await this.pdf.generarPdf(html);

    const archivoId = await this.archivos.subir(
      buffer,
      `comprobante-${datos.reservaCodigo || pago.reserva_id}-abono-${datos.abonoNumero}.pdf`,
      'application/pdf',
      'recibo',
      pago.registrado_por ?? undefined,
      pago.reserva_id,
    );

    pago.recibo_archivo_id = archivoId;
    await this.pagos.save(pago);
    return archivoId;
  }

  /** URL firmada de descarga; genera el PDF si todavía no existe. */
  async urlRecibo(pagoId: string): Promise<{ url: string; expira_en: Date }> {
    const archivoId = await this.asegurarRecibo(pagoId);
    const url = await this.archivos.obtenerUrlFirmada(archivoId);
    return { url, expira_en: new Date(Date.now() + 5 * 60 * 1000) };
  }

  /** Arma los datos que pinta la plantilla. */
  private async datosComprobante(pago: Pago): Promise<ComprobanteData> {
    const reserva = await this.reservas.findOne({ where: { id: pago.reserva_id } });
    if (!reserva) throw DomainError.noEncontrado('Reserva');

    const [metodo, titular, fecha, config] = await Promise.all([
      this.metodos.findOne({ where: { id: pago.metodo_id } }),
      this.pasajeros.findOne({ where: { reserva_id: reserva.id, es_titular: true } }),
      reserva.fecha_tour_id ? this.fechas.findOne({ where: { id: reserva.fecha_tour_id } }) : null,
      this.config.listar(),
    ]);
    const tour = fecha ? await this.tours.findOne({ where: { id: fecha.tour_id } }) : null;

    // Número de abono: posición del pago entre los movimientos vigentes.
    const movimientos = await this.pagos.find({
      where: { reserva_id: reserva.id },
      order: { creado_en: 'ASC' },
    });
    const vigentes = movimientos.filter((p) => p.estado !== 'anulado');
    const indice = vigentes.findIndex((p) => p.id === pago.id);
    const abonoNumero = indice >= 0 ? indice + 1 : vigentes.length + 1;

    const { totalUsd: total, abonadoUsd: pagado, saldoUsd: saldo } = resumenPagoReserva(reserva);

    const estado: EstadoComprobante =
      pago.estado === 'aprobado'
        ? (Number.parseFloat(saldo) <= TOLERANCIA ? 'final' : 'abono')
        : 'acuse';

    const codigo = reserva.codigo || reserva.ref_corta;
    const moneda = pago.moneda === 'USDT' ? 'USDT' : pago.moneda;
    const monto = Number(pago.monto_reportado ?? pago.monto);
    const firmaArchivoId = config.firma_empresa_archivo_id
      ? String(config.firma_empresa_archivo_id)
      : '';

    return {
      agencia: {
        nombre: String(config.agencia_nombre ?? 'Escapate Tours'),
        telefono: String(
          config.agencia_telefono ?? config.agencia_whatsapp ?? config.whatsapp_agencia ?? '0414-156-3709',
        ),
        ubicacion: String(config.agencia_direccion ?? 'Caracas — Sabana Grande'),
        rif: String(config.agencia_rif ?? 'J-503198427'),
      },
      // Mismo logo y firma que el voucher: la papelería se ve consistente.
      logoDataUrl: LOGO_ESCAPATE_DATA_URL,
      firmaEmpresaDataUrl: await this.dataUrlArchivo(firmaArchivoId),
      numero: `REC-${codigo}-${String(abonoNumero).padStart(2, '0')}`,
      estado,
      emitidoEn: fechaCorta(pago.creado_en ?? pago.fecha_pago),
      reservaCodigo: codigo,
      titular: titular?.nombre ?? '',
      tourNombre: tour?.nombre ?? '',
      fechaSalida: fechaCorta(fecha?.fecha_salida ?? null),
      horaSalida: tour?.hora_salida ?? '',
      fechaPago: fechaCorta(pago.fecha_pago),
      metodo: ETIQUETA_METODO[metodo?.clave ?? ''] ?? metodo?.nombre ?? 'Pago',
      referencia: pago.referencia ?? '',
      nota: String((pago.campos_extra as Record<string, unknown> | undefined)?._nota ?? ''),
      moneda,
      monto: monto.toFixed(2),
      tasa: pago.tasa && Number(pago.tasa) > 0 ? Number(pago.tasa).toFixed(2) : null,
      montoUsd: num(pago.monto_usd_equivalente).toFixed(2),
      abonoNumero,
      totalUsd: total,
      pagadoUsd: pagado,
      saldoUsd: saldo,
    };
  }

  /**
   * Genera el comprobante sin propagar el error: un fallo de Chromium no debe
   * tumbar el registro del pago (el recibo se regenera al descargarlo).
   */
  async generarEnSegundoPlano(pagoId: string): Promise<void> {
    try {
      await this.asegurarRecibo(pagoId);
    } catch (error) {
      this.logger.warn(`No se pudo generar el comprobante del pago ${pagoId}: ${error}`);
    }
  }

  /** Data URL de un archivo del storage ('' si no existe o falla la lectura). */
  private async dataUrlArchivo(archivoId: string): Promise<string> {
    if (!archivoId) return '';
    try {
      const { buffer, mime } = await this.archivos.obtenerBuffer(archivoId);
      return `data:${mime};base64,${buffer.toString('base64')}`;
    } catch {
      // La firma es decorativa: si el archivo se perdió, el recibo sale sin ella.
      return '';
    }
  }
}
