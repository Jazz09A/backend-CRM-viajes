import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import QRCode from 'qrcode';
import { OUTBOX_PORT, type OutboxOps, type OutboxPort } from '../../common/outbox.port';
import { OutboxLegacy } from '../../common/infrastructure/outbox.legacy';
import { Archivo, Configuracion, Firma, PlantillaTerminosVersion, Reserva, Voucher, Pasajero, FechaTour, Tour, PuntoSalida, TourFormVersion, TourPuntoAbordaje } from '../../database/entities';
import { DomainError } from '../../common/errors';
import { ArchivosService } from '../archivos/archivos.service';
import { VoucherPdfService } from './voucher-pdf.service';
import { VouchersGateway } from './vouchers.gateway';
import { generarHtmlVoucher, type SeleccionGrupo } from './voucher-template';
import { type MomentoComida, horaLegible } from '../reservas/domain/tipos';
import { resumenPagoReserva } from '../reservas/domain/precio';
import { afectados, ph } from '../../common/sql.util';
import { firmarEnlaceVoucher } from '../../common/crypto.util';
import { EmailOtpService } from '../correo/otp.service';

/** "15 de diciembre de 2026" desde 'YYYY-MM-DD' (sin desfase de zona). */
function formatearFechaLarga(fecha: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(fecha.trim());
  if (!m) return fecha;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('es-VE', { day: 'numeric', month: 'long', year: 'numeric' });
}

const ETIQUETA_CATEGORIA: Record<string, string> = {
  adulto: 'adultos',
  nino: 'niños',
  tercera_edad: 'tercera edad',
  infante: 'infantes',
};

/** "3 pasajeros (2 adultos, 1 niño)" a partir de las categorías. */
function resumenPasajeros(pasajeros: { categoria?: string | null }[]): string {
  const total = pasajeros.length;
  if (total === 0) return 'Sin pasajeros';
  const porCategoria = new Map<string, number>();
  for (const p of pasajeros) {
    const cat = p.categoria ?? 'adulto';
    porCategoria.set(cat, (porCategoria.get(cat) ?? 0) + 1);
  }
  const partes = [...porCategoria.entries()].map(([cat, n]) => {
    const etiqueta = ETIQUETA_CATEGORIA[cat] ?? cat;
    const singular = etiqueta.endsWith('s') ? etiqueta.slice(0, -1) : etiqueta;
    return `${n} ${n === 1 ? singular : etiqueta}`;
  });
  return `${total} ${total === 1 ? 'pasajero' : 'pasajeros'} (${partes.join(', ')})`;
}

const MOMENTO_SEL: Record<MomentoComida, string> = {
  desayuno: 'Desayuno',
  almuerzo: 'Almuerzo',
  cena: 'Cena',
};

/** Selecciones legibles del pasajero agrupadas por día (tag `comida` del campo). */
export function agruparSelecciones(
  campos: Record<string, unknown>[],
  respuestas: Record<string, unknown>,
): SeleccionGrupo[] {
  const grupos = new Map<number | null, string[]>();
  const agregar = (dia: number | null, texto: string) => {
    const items = grupos.get(dia) ?? [];
    items.push(texto);
    grupos.set(dia, items);
  };
  for (const campo of campos) {
    const id = String(campo?.id ?? '');
    const tipo = String(campo?.tipo ?? '');
    if (!id || id === 'punto_abordaje') continue;
    if (tipo !== 'select' && tipo !== 'multiselect') continue;
    const valor = respuestas[id];
    if (valor === undefined || valor === null || valor === '') continue;
    const valores = (Array.isArray(valor) ? valor : [valor]).filter(
      (v): v is string => typeof v === 'string' && v !== '',
    );
    if (!valores.length) continue;
    const opciones = Array.isArray(campo.opciones) ? campo.opciones : [];
    const legibles = valores.map((v) => {
      const op = opciones.find((o) => (o as { valor?: unknown })?.valor === v) as
        | { label?: string }
        | undefined;
      return op?.label ?? v;
    });
    const comida = campo.comida as { momento?: MomentoComida; dia?: unknown } | undefined;
    const dia = typeof comida?.dia === 'number' ? comida.dia : null;
    if (dia !== null) {
      const momento = MOMENTO_SEL[comida?.momento as MomentoComida] ?? String(comida?.momento ?? '');
      agregar(dia, `${momento}: ${legibles.join(', ')}`);
      continue;
    }
    // Campos a mano sin tag `comida` pero con label «X · Día N».
    const label = String(campo.label ?? id);
    const m = /^(.*?)\s*·\s*D[ií]a\s+(\d+)\s*$/i.exec(label);
    if (m) agregar(Number(m[2]), `${m[1].trim()}: ${legibles.join(', ')}`);
    else agregar(null, `${label}: ${legibles.join(', ')}`);
  }
  return [...grupos.entries()].map(([dia, items]) => ({
    titulo: dia === null ? null : `Día ${dia}`,
    items,
  }));
}

/** Vouchers PDF (spec 6.6, 8.7). La generación real corre en el worker. */
@Injectable()
export class VouchersService {
  private readonly logger = new Logger(VouchersService.name);
  private readonly procesando = new Set<string>();

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(Voucher) private readonly vouchers: Repository<Voucher>,
    @InjectRepository(Archivo) private readonly archivos: Repository<Archivo>,
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(Pasajero) private readonly pasajeros: Repository<Pasajero>,
    @InjectRepository(FechaTour) private readonly fechas: Repository<FechaTour>,
    @InjectRepository(Tour) private readonly tours: Repository<Tour>,
    @InjectRepository(Firma) private readonly firmas: Repository<Firma>,
    @InjectRepository(PuntoSalida) private readonly puntos: Repository<PuntoSalida>,
    @InjectRepository(TourFormVersion) private readonly formVersions: Repository<TourFormVersion>,
    @InjectRepository(TourPuntoAbordaje) private readonly tourPuntos: Repository<TourPuntoAbordaje>,
    @InjectRepository(Configuracion) private readonly configRepo: Repository<Configuracion>,
    private readonly archivosService: ArchivosService,
    private readonly pdfService: VoucherPdfService,
    private readonly vouchersGateway: VouchersGateway,
    private readonly config: ConfigService,
    private readonly correo: EmailOtpService,
    @Inject(OUTBOX_PORT) private readonly outboxPort: OutboxPort,
    private readonly outboxLegacy: OutboxLegacy,
  ) {}

  listarPorReserva(reservaId: string) {
    return this.vouchers.find({ where: { reserva_id: reservaId }, order: { version: 'DESC' } });
  }

  async regenerar(reservaId: string, motivo: string) {
    const vigentes = await this.vouchers.find({ where: { reserva_id: reservaId, vigente: true } });
    for (const v of vigentes) {
      v.vigente = false;
      v.estado = 'reemplazado';
      await this.vouchers.save(v);
    }
    const max = await this.vouchers.maximum('version', { reserva_id: reservaId });
    const voucher = await this.vouchers.save(
      this.vouchers.create({
        reserva_id: reservaId,
        version: (max ?? 0) + 1,
        tipo: 'final',
        estado: 'generando',
        vigente: false,
        motivo_regeneracion: motivo,
      }),
    );
    // Encolar evento outbox para el worker (respaldo si el disparo directo falla)
    await this.outbox('voucher.generar', { voucher_id: voucher.id, reserva_id: reservaId });
    this.procesarEnSegundoPlano(voucher.id);
    return voucher;
  }

  async urlDescarga(voucherId: string) {
    const voucher = await this.vouchers.findOne({ where: { id: voucherId } });
    if (!voucher) throw DomainError.noEncontrado('Voucher');
    if (voucher.estado !== 'listo' || !voucher.archivo_id) {
      throw DomainError.transicionInvalida('El voucher aún no está listo');
    }
    return { url: await this.archivosService.obtenerUrlFirmada(voucher.archivo_id), expira_en: new Date(Date.now() + 5 * 60 * 1000) };
  }

  async procesarVoucher(voucherId: string): Promise<void> {
    if (this.procesando.has(voucherId)) return;
    this.procesando.add(voucherId);
    try {
      await this.procesarVoucherReclamado(voucherId);
    } finally {
      this.procesando.delete(voucherId);
    }
  }

  private async procesarVoucherReclamado(voucherId: string): Promise<void> {
    const voucher = await this.reclamarParaProcesar(voucherId);
    if (!voucher) return;

    try {
      const datos = await this.cargarDatosVoucher(voucher.reserva_id);
      const appUrl = this.config.get<string>('publicAppUrl') ?? 'http://localhost:8080';
      const qrUrl = `${appUrl}/v/${datos.verifToken}`;
      datos.qrDataUrl = await QRCode.toDataURL(qrUrl, { width: 240, margin: 1 });
      const html = generarHtmlVoucher(datos);
      const pdfBuffer = await this.pdfService.generarPdf(html);
      
      const archivoId = await this.archivosService.subir(
        pdfBuffer,
        `voucher-${voucher.reserva_id}-v${voucher.version}.pdf`,
        'application/pdf',
        'voucher',
        undefined,
        voucher.reserva_id,
      );

      // En transacción: actualizar voucher y desactivar otros vigentes
      voucher.archivo_id = archivoId;
      voucher.estado = 'listo';
      voucher.vigente = true;
      voucher.generado_en = new Date();
      voucher.error = null;
      await this.vouchers.save(voucher);

      // Desactivar otros vouchers vigentes de la misma reserva
      await this.vouchers
        .createQueryBuilder()
        .update(Voucher)
        .set({ vigente: false, estado: 'reemplazado' })
        .where('reserva_id = :reservaId', { reservaId: voucher.reserva_id })
        .andWhere('id != :voucherId', { voucherId: voucher.id })
        .andWhere('vigente = :vigente', { vigente: true })
        .execute();

      // Push al cliente que espera en la pantalla del voucher: cambia el
      // estado sin recargar. Sin sockets suscritos es un no-op (queda el
      // polling del frontend como respaldo).
      this.vouchersGateway.avisarListo(voucher.reserva_id, {
        voucher_id: voucher.id,
        version: voucher.version,
      });

      // Enviar el voucher por correo al titular verificado. Un fallo de correo
      // no invalida el voucher ya generado.
      try {
        await this.enviarVoucherPorCorreo(voucher.reserva_id);
      } catch (error) {
        this.logger.error(
          `No se pudo enviar el voucher ${voucherId} por correo: ${(error as Error).message}`,
        );
      }

      this.logger.log(`Voucher ${voucherId} generado exitosamente`);
    } catch (error) {
      this.logger.error(`Error generando voucher ${voucherId}: ${error}`);
      voucher.estado = 'error';
      voucher.error = error instanceof Error ? error.message : 'Error desconocido';
      await this.vouchers.save(voucher);
      throw error; // Re-lanzar para que el worker reintente
    }
  }

  async procesarPendienteEnSegundoPlano(reservaId: string): Promise<void> {
    try {
      const voucher = await this.vouchers.findOne({
        where: { reserva_id: reservaId, estado: 'generando' },
        order: { version: 'DESC' },
      });
      if (!voucher) return;
      this.procesarEnSegundoPlano(voucher.id);
    } catch (error) {
      this.logger.warn(`No se pudo iniciar el voucher de la reserva ${reservaId}: ${(error as Error).message}`);
    }
  }

  private procesarEnSegundoPlano(voucherId: string): void {
    // procesarVoucher ya registra el fallo y el outbox reintenta después.
    void this.procesarVoucher(voucherId).catch(() => undefined);
  }

  private async reclamarParaProcesar(voucherId: string): Promise<Voucher | null> {
    const voucher = await this.vouchers.findOne({ where: { id: voucherId } });
    if (!voucher || (voucher.estado !== 'generando' && voucher.estado !== 'error')) return null;
    const d = this.ds.options.type as string;
    const resultado = await this.ds.query(
      `UPDATE voucher
       SET estado = 'generando', intentos = intentos + 1
       WHERE id = ${ph(d, 0)}
         AND estado IN (${ph(d, 1)}, ${ph(d, 2)})
         AND intentos = ${ph(d, 3)}`,
      [voucherId, 'generando', 'error', voucher.intentos],
    );
    if (afectados(d, resultado) !== 1) return null;
    voucher.estado = 'generando';
    voucher.intentos += 1;
    return voucher;
  }

  /**
   * Envía por correo el voucher vigente al correo verificado del titular.
   *
   * Sólo se envía si `reserva.correo_verificado` tiene valor (el titular pasó
   * el OTP) y el voucher está listo. Es idempotente a nivel de datos: cada
   * regeneración reenvía la versión vigente.
   */
  private async enviarVoucherPorCorreo(reservaId: string): Promise<void> {
    if (!this.correo.habilitado) return;
    const reserva = await this.reservas.findOne({ where: { id: reservaId } });
    if (!reserva?.correo_verificado) return;

    const voucher = await this.vouchers.findOne({
      where: { reserva_id: reservaId, vigente: true, estado: 'listo' },
      order: { version: 'DESC' },
    });
    if (!voucher?.archivo_id) return;

    const datos = await this.cargarDatosVoucher(reservaId);
    const { buffer } = await this.archivosService.obtenerBuffer(voucher.archivo_id);

    // Enlace de larga duración firmado con HMAC: el correo no puede depender
    // del token del enlace de reserva (caduca con la reserva) ni de una URL
    // firmada del storage de 5 minutos.
    const baseApi = this.config.get<string>('publicApiUrl') ?? 'http://localhost:3001';
    const secreto = this.config.get<string>('fileSigningSecret') ?? 'dev-file-secret-cambiar';
    const dias = Number(this.config.get<number>('voucherEmailLinkTtlDays') ?? 30);
    const { exp, sig } = firmarEnlaceVoucher(
      secreto,
      voucher.id,
      new Date(Date.now() + dias * 24 * 3600 * 1000),
    );
    const voucherUrl = `${baseApi}/api/v1/public/voucher/${voucher.id}/descarga-email?exp=${exp}&sig=${sig}`;

    const resumen = resumenPagoReserva(reserva);
    const dinero = (monto: string) => `$${monto}`;

    await this.correo.enviarVoucher({
      to: reserva.correo_verificado,
      customerName: datos.titularNombre,
      voucherCode: datos.codigoReserva,
      tourName: datos.tourNombre,
      tourDate: formatearFechaLarga(datos.fechaSalida),
      meetingTime: datos.horaSalida ? horaLegible(datos.horaSalida) : 'Por confirmar',
      meetingPoint: datos.puntoAbordaje,
      passengers: resumenPasajeros(datos.pasajeros),
      total: dinero(resumen.totalUsd),
      paid: dinero(resumen.abonadoUsd),
      balance: dinero(resumen.saldoUsd),
      status: 'Reserva confirmada',
      voucherUrl,
      pdf: buffer,
      reservaId,
    });
  }

  private outboxOps(): OutboxOps {
    return this.config.get('caFlags', { infer: true })?.OUTBOX_PORT
      ? this.outboxPort
      : this.outboxLegacy;
  }

  private outbox(tipo: string, payload: Record<string, unknown>) {
    return this.outboxOps().encolar(tipo, payload);
  }

  private async cargarDatosVoucher(reservaId: string) {
    const reserva = await this.reservas.findOne({ where: { id: reservaId } });
    if (!reserva) throw DomainError.noEncontrado('Reserva');

    const [pasajeros, fecha, firmaVigente] = await Promise.all([
      this.pasajeros.find({ where: { reserva_id: reservaId }, order: { orden: 'ASC' } }),
      this.fechas.findOne({ where: { id: reserva.fecha_tour_id } }),
      this.firmas.findOne({ where: { reserva_id: reservaId, vigente: true }, order: { creado_en: 'DESC' } }),
    ]);

    if (!fecha) throw DomainError.noEncontrado('Fecha de tour');
    const tour = await this.tours.findOne({ where: { id: fecha.tour_id } });
    if (!tour) throw DomainError.noEncontrado('Tour');

    const titular = pasajeros.find((p) => p.es_titular) ?? pasajeros[0];
    const verifToken = reserva.verif_token ?? '';

    // Punto de salida elegido en el formulario (catálogo global).
    const globales = (reserva.respuestas_globales ?? {}) as Record<string, unknown>;
    const claveGlobal = typeof globales['punto_abordaje'] === 'string' ? String(globales['punto_abordaje']) : '';
    // Sólo los puntos activos sirven para traducir claves → nombre legible.
    const [puntosCat, puntosTour] = await Promise.all([
      this.puntos.find(),
      this.tourPuntos.find({ where: { tour_id: tour.id, activo: true } }),
    ]);
    const puntosPorClave = new Map(puntosCat.map((p) => [p.clave, p.nombre]));
    // La hora de recogida es por tour (`tour_punto_abordaje`), no la del
    // catálogo global; si la hora se confirma después se indica.
    const puntosDelTour = new Map(puntosTour.map((p) => [p.clave, p]));
    const nombrePunto = (clave: string): string => {
      if (!clave) return 'Por definir';
      // Pseudo-clave del selector de ciudades: el punto exacto de Caracas se
      // confirma después por WhatsApp.
      if (clave === 'caracas') return 'Caracas — punto por confirmar';
      const delTour = puntosDelTour.get(clave);
      if (delTour) {
        const hora = delTour.confirmar_hora
          ? 'hora por confirmar'
          : delTour.hora
            ? horaLegible(delTour.hora)
            : '';
        return hora ? `${delTour.nombre} (${hora})` : delTour.nombre;
      }
      const nombre = puntosPorClave.get(clave) ?? clave.replace(/_/g, ' ');
      return nombre;
    };
    // Cada pasajero puede salir de un punto distinto (salida personalizada);
    // si no respondió, hereda el punto global de la reserva.
    const puntoDePasajero = (p: Pasajero): string => {
      const respuestas = (p.respuestas ?? {}) as Record<string, unknown>;
      const clave = typeof respuestas['punto_abordaje'] === 'string' ? String(respuestas['punto_abordaje']) : '';
      return nombrePunto(clave || claveGlobal);
    };
    // El titular resume la salida en la cabecera; cada fila lleva su propio punto.
    const puntoAbordaje = titular ? puntoDePasajero(titular) : nombrePunto(claveGlobal);
    // Con más de un punto distinto entre pasajeros, cada fila muestra su
    // "Salida:" para identificarlos (si no, basta el punto de la cabecera).
    const multiplesPuntos = new Set(pasajeros.map((p) => puntoDePasajero(p))).size > 1;

    // Formulario con el que se registró la reserva: traduce las respuestas
    // por pasajero (almuerzo, sabor de empanada…) a etiquetas legibles.
    const formVersion = reserva.form_version_id
      ? await this.formVersions.findOne({ where: { id: reserva.form_version_id } })
      : await this.formVersions.findOne({ where: { tour_id: tour.id, estado: 'publicada' } });
    const camposForm =
      ((formVersion?.definicion ?? {}) as { campos?: Record<string, unknown>[] }).campos ?? [];

    const [firmaEmpresaDataUrl, firmaCliente, configAgencia] = await Promise.all([
      this.dataUrlFirmaEmpresa(),
      firmaVigente
        ? this.firmaClienteDataUrl(firmaVigente)
        : Promise.resolve({ dataUrl: '', archivoPerdido: false }),
      this.configRepo.findOne({ where: { clave: 'agencia_nombre' } }),
    ]);
    const agenciaNombre =
      typeof configAgencia?.valor === 'string' && configAgencia.valor.trim()
        ? configAgencia.valor
        : 'Escapate Tours';

    // Versión legible de los términos que firmó el titular (número de la
    // versión, no el UUID).
    const versionTerminos = firmaVigente?.terminos_version_id
      ? await this.ds
          .getRepository(PlantillaTerminosVersion)
          .findOne({ where: { id: firmaVigente.terminos_version_id } })
      : null;
    const terminosVersion = versionTerminos ? `v${versionTerminos.version}` : '';

    const resumen = resumenPagoReserva(reserva);

    return {
      agenciaNombre,
      codigoReserva: reserva.codigo ?? reserva.ref_corta ?? reserva.id,
      titularNombre: titular?.nombre ?? 'Cliente',
      tourNombre: tour.nombre,
      fechaSalida: fecha.fecha_salida,
      horaSalida: fecha.hora_salida,
      puntoAbordaje,
      multiplesPuntos,
      pasajeros: pasajeros.map((p) => {
        const respuestas = (p.respuestas ?? {}) as Record<string, unknown>;
        const detalle =
          typeof respuestas['detalle_alergias'] === 'string'
            ? String(respuestas['detalle_alergias']).trim()
            : '';
        return {
          nombre: p.nombre,
          // Categoría para el resumen del correo ("3 pasajeros (2 adultos…)").
          categoria: p.categoria ?? null,
          // Sin etiqueta de categoría en el voucher: los menores de 5 años
          // viajan gratis y sólo se muestra la nota de «sin costo».
          nota:
            p.categoria === 'infante'
              ? 'Sin costo · viaja en piernas de su representante'
              : '',
          documento: p.documento_ultimos4 ? `***${p.documento_ultimos4}` : 'Sin documento',
          // Punto de salida propio del pasajero (si lo definió) o el de la reserva.
          puntoAbordaje: puntoDePasajero(p),
          selecciones: agruparSelecciones(camposForm, respuestas),
          // Condición médica declarada por pasajero (campo `detalle_alergias`).
          alergias: detalle ? detalle : undefined,
        };
      }),
      totalUsd: resumen.totalUsd,
      abonadoUsd: resumen.abonadoUsd,
      saldoUsd: resumen.saldoUsd,
      verifToken,
      qrDataUrl: '',
      firmaEmpresaDataUrl,
      firmaClienteDataUrl: firmaCliente.dataUrl,
      firmaClienteArchivoPerdido: firmaCliente.archivoPerdido,
      firmaClienteNombre: titular?.nombre ?? 'Titular',
      firmaClienteFecha: firmaVigente ? new Date(firmaVigente.firmada_en).toLocaleDateString('es-VE') : '',
      // Versión legible de los términos firmados (número de la versión).
      terminosVersion,
      emitidoEn: new Date().toLocaleString('es-VE'),
    };
  }

  /** Data URL de la firma de la empresa configurada en el panel ('', si no hay). */
  private async dataUrlFirmaEmpresa(): Promise<string> {
    const fila = await this.configRepo.findOne({ where: { clave: 'firma_empresa_archivo_id' } });
    const archivoId = fila?.valor ? String(fila.valor) : '';
    if (!archivoId) return '';
    return this.dataUrlArchivo(archivoId);
  }

  /** Data URL PNG/JPEG de un archivo guardado en storage ('', si falla). */
  private async dataUrlArchivo(archivoId: string): Promise<string> {
    try {
      const { buffer, mime } = await this.archivosService.obtenerBuffer(archivoId);
      return `data:${mime};base64,${buffer.toString('base64')}`;
    } catch {
      // El archivo puede haber sido eliminado del storage: la firma queda en blanco.
      return '';
    }
  }

  /**
   * Imagen de la firma del cliente para el voucher.
   *
   * Si el archivo ya no está en el storage (p. ej. se perdió en un redeploy del
   * contenedor), se marca `archivoPerdido` para que el PDF lo diga en lugar de
   * dejar la casilla de la firma vacía en silencio.
   */
  private async firmaClienteDataUrl(
    firma: Firma,
  ): Promise<{ dataUrl: string; archivoPerdido: boolean }> {
    try {
      const { buffer, mime } = await this.archivosService.obtenerBuffer(firma.archivo_id);
      return { dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, archivoPerdido: false };
    } catch (e) {
      this.logger.warn(
        `Voucher: archivo de la firma no disponible (reserva ${firma.reserva_id}): ${(e as Error).message}`,
      );
      return { dataUrl: '', archivoPerdido: true };
    }
  }
}
