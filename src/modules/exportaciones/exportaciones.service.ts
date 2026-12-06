import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, Repository } from 'typeorm';
import { Workbook, Worksheet } from 'exceljs';
import { AppConfig } from '../../config/configuration';
import {
  Archivo,
  Cliente,
  Exportacion,
  Pasajero,
  Pago,
  Reserva,
  TipoExportacion,
} from '../../database/entities';
import { ApiError } from '../../common/errors';
import { afectados, ph } from '../../common/sql.util';
import { descifrarONull } from '../../common/datos-sensibles';
import { ArchivosService } from '../archivos/archivos.service';
import { UsuarioActual } from '../../common/decorators/current-user.decorator';
import { Rol } from '../../common/decorators/roles.decorator';
import { esCampoComida, horaLegible, type CampoDef } from '../reservas/domain';

const PERMISOS_POR_TIPO: Record<TipoExportacion, Rol[]> = {
  reservas: ['superadmin', 'administrador', 'operador', 'validador'],
  tours: ['superadmin', 'administrador', 'operador'],
  pasajeros_tour: ['superadmin', 'administrador', 'operador', 'guia'],
  clientes: ['superadmin', 'administrador', 'operador'],
  pagos: ['superadmin', 'administrador', 'validador'],
  manifest: ['superadmin', 'administrador', 'operador', 'guia'],
  cocina: ['superadmin', 'administrador', 'operador', 'guia'],
};

const SIN_SELECCION = 'Sin selección';

const RELLENO_TITULO = 'FF1F4E79';
const RELLENO_SECCION = 'FF0F6E6B';
const RELLENO_CEBRA = 'FFF4F7FB';
const RELLENO_TOTAL = 'FFE8EEF5';
const TINTA_BLANCA = 'FFFFFFFF';
const BORDE_SUAVE = 'FFD0D7DE';

type RolComida = 'desayuno' | 'almuerzo' | 'menu_infantil' | 'extra';

interface CampoComidaExport {
  id: string;
  label: string;
  rol: RolComida;
  etiquetas: Map<string, string>;
}

interface ColumnaCocina {
  header: string;
  key: string;
  width: number;
  wrap?: boolean;
}

interface BloqueConteo {
  titulo: string;
  filas: { opcion: string; cantidad: number; pasajeros: string }[];
  total: number;
}

interface DatosCocina {
  titulo: string;
  columnas: ColumnaCocina[];
  filas: Record<string, unknown>[];
  bloques: BloqueConteo[];
}

const CATEGORIAS_LEGIBLES: Record<string, string> = {
  adulto: 'Adulto',
  nino: 'Niño',
  tercera_edad: 'Tercera edad',
  infante: 'Infante',
};

const NOMBRES_ARCHIVO: Record<TipoExportacion, string> = {
  reservas: 'reservas',
  tours: 'tours',
  pasajeros_tour: 'pasajeros-tour',
  clientes: 'clientes',
  pagos: 'pagos',
  manifest: 'manifest',
  cocina: 'cocina',
};

@Injectable()
export class ExportacionesService {
  private readonly logger = new Logger(ExportacionesService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @InjectRepository(Exportacion) private readonly exportaciones: Repository<Exportacion>,
    private readonly archivosService: ArchivosService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /**
   * Solicita una exportación. Valida permisos y encola el job.
   */
  async solicitar(
    tipo: TipoExportacion,
    filtros: Record<string, unknown>,
    usuario: UsuarioActual,
  ): Promise<Exportacion> {
    // Validar permisos
    const rolesPermitidos = PERMISOS_POR_TIPO[tipo];
    const tienePermiso = usuario.roles.some((r) => rolesPermitidos.includes(r));
    if (!tienePermiso) {
      throw ApiError.sinPermiso(`exportar ${tipo}`);
    }

    // Validar filtros requeridos
    this.validarFiltros(tipo, filtros);

    const exportacion = this.exportaciones.create({
      tipo,
      filtros,
      estado: 'en_cola',
      solicitada_por: usuario.id,
      intentos: 0,
    });
    const guardada = await this.exportaciones.save(exportacion);

    // Encolar job
    await this.outbox('exportacion.generar', { exportacion_id: guardada.id });

    this.logger.log(`Exportación ${guardada.id} (${tipo}) solicitada por ${usuario.id}`);
    return guardada;
  }

  /**
   * Lista exportaciones del usuario (o todas para superadmin).
   */
  async listar(usuario: UsuarioActual): Promise<Exportacion[]> {
    const esSuperadmin = usuario.roles.some((r) => r === 'superadmin' || r === 'administrador');
    const where = esSuperadmin ? {} : { solicitada_por: usuario.id };
    return this.exportaciones.find({
      where,
      order: { creado_en: 'DESC' },
      take: 50,
    });
  }

  /**
   * Obtiene una exportación por ID.
   */
  async obtener(id: string, usuario: UsuarioActual): Promise<Exportacion> {
    const exportacion = await this.exportaciones.findOne({ where: { id } });
    if (!exportacion) throw ApiError.noEncontrado('Exportación');

    // Solo el solicitante o superadmin puede ver
    const esSuperadmin = usuario.roles.some((r) => r === 'superadmin' || r === 'administrador');
    if (!esSuperadmin && exportacion.solicitada_por !== usuario.id) {
      throw ApiError.sinPermiso('ver esta exportación');
    }

    return exportacion;
  }

  /**
   * Genera URL firmada para descarga.
   */
  async descargar(id: string, usuario: UsuarioActual): Promise<{ url: string; expira_en: Date }> {
    const exportacion = await this.obtener(id, usuario);
    
    if (exportacion.estado !== 'lista' || !exportacion.archivo_id) {
      throw ApiError.transicionInvalida('La exportación aún no está lista');
    }

    if (exportacion.expira_en && exportacion.expira_en < new Date()) {
      exportacion.estado = 'expirada';
      await this.exportaciones.save(exportacion);
      throw ApiError.transicionInvalida('La exportación ha expirado');
    }

    const url = await this.archivosService.obtenerUrlFirmada(exportacion.archivo_id);
    return { url, expira_en: exportacion.expira_en ?? new Date(Date.now() + 24 * 3600 * 1000) };
  }

  /**
   * Procesa una exportación: genera XLSX, sube a storage, marca lista.
   * Llamado por el worker/outbox.
   */
  async procesar(id: string): Promise<void> {
    const exportacion = await this.exportaciones.findOne({ where: { id } });
    if (!exportacion || exportacion.estado !== 'en_cola') return;

    try {
      exportacion.estado = 'procesando';
      exportacion.intentos += 1;
      await this.exportaciones.save(exportacion);

      // Generar XLSX según tipo
      const workbook = await this.generarWorkbook(exportacion.tipo, exportacion.filtros);
      const buffer = await workbook.xlsx.writeBuffer();

      const nombreArchivo = `${NOMBRES_ARCHIVO[exportacion.tipo]}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      const archivoId = await this.archivosService.subir(
        Buffer.from(buffer),
        nombreArchivo,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'exportacion',
        exportacion.solicitada_por,
      );

      exportacion.archivo_id = archivoId;
      exportacion.nombre_archivo = nombreArchivo;
      exportacion.estado = 'lista';
      exportacion.expira_en = new Date(Date.now() + 24 * 3600 * 1000); // 24h
      exportacion.error = null;
      await this.exportaciones.save(exportacion);

      this.logger.log(`Exportación ${id} procesada exitosamente`);
    } catch (error) {
      this.logger.error(`Error procesando exportación ${id}: ${error}`);
      exportacion.estado = 'error';
      exportacion.error = error instanceof Error ? error.message : 'Error desconocido';
      await this.exportaciones.save(exportacion);
      throw error; // Re-lanzar para que el worker reintente
    }
  }

  /**
   * Marca exportaciones expiradas (job de limpieza).
   */
  async expirarAntiguas(): Promise<number> {
    const d = this.ds.options.type as string;
    const res = await this.ds.query(
      `UPDATE exportacion SET estado = ${ph(d, 0)}
       WHERE estado = ${ph(d, 1)} AND expira_en IS NOT NULL AND expira_en < ${ph(d, 2)}`,
      ['expirada', 'lista', new Date().toISOString()],
    );
    return afectados(d, res);
  }

  // ── Generación de workbooks ──────────────────────────────────────────

  private async generarWorkbook(tipo: TipoExportacion, filtros: Record<string, unknown>): Promise<Workbook> {
    const wb = new Workbook();
    wb.creator = 'Escapate Tours';
    wb.created = new Date();

    switch (tipo) {
      case 'reservas':
        await this.hojaReservas(wb, filtros);
        break;
      case 'tours':
        await this.hojaTours(wb, filtros);
        break;
      case 'pasajeros_tour':
        await this.hojaPasajerosTour(wb, filtros);
        break;
      case 'clientes':
        await this.hojaClientes(wb, filtros);
        break;
      case 'pagos':
        await this.hojaPagos(wb, filtros);
        break;
      case 'manifest':
        await this.hojaManifest(wb, filtros);
        break;
      case 'cocina':
        await this.hojasCocina(wb, filtros);
        break;
      default:
        throw ApiError.validacion(`Tipo de exportación no soportado: ${tipo}`);
    }

    return wb;
  }

  private async hojaReservas(wb: Workbook, filtros: Record<string, unknown>) {
    const ws = wb.addWorksheet('Reservas');
    ws.columns = [
      { header: 'Código', key: 'codigo', width: 15 },
      { header: 'Titular', key: 'titular', width: 30 },
      { header: 'Tour', key: 'tour', width: 25 },
      { header: 'Fecha Salida', key: 'fecha_salida', width: 15 },
      { header: 'Estado', key: 'estado', width: 15 },
      { header: 'Estado Pago', key: 'estado_pago', width: 15 },
      { header: 'Total USD', key: 'total_usd', width: 12 },
      { header: 'Pasajeros', key: 'pasajeros', width: 10 },
      { header: 'Creada', key: 'creada_en', width: 20 },
    ];

    const d = this.ds.options.type as string;
    const condiciones: string[] = [];
    const params: unknown[] = [];

    if (filtros.estado) {
      condiciones.push(`r.estado = ${ph(d, params.length)}`);
      params.push(filtros.estado);
    }
    if (filtros.fecha_desde) {
      condiciones.push(`ft.fecha_salida >= ${ph(d, params.length)}`);
      params.push(filtros.fecha_desde);
    }
    if (filtros.fecha_hasta) {
      condiciones.push(`ft.fecha_salida <= ${ph(d, params.length)}`);
      params.push(filtros.fecha_hasta);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const rows = await this.ds.query(
      `SELECT r.codigo, r.estado, r.estado_pago, r.total_usd, r.creado_en,
              t.nombre as tour_nombre, ft.fecha_salida,
              (SELECT COUNT(*) FROM pasajero p WHERE p.reserva_id = r.id) as pasajeros
       FROM reserva r
       JOIN fecha_tour ft ON ft.id = r.fecha_tour_id
       JOIN tour t ON t.id = ft.tour_id
       ${where}
       ORDER BY r.creado_en DESC
       LIMIT 10000`,
      params,
    );

    for (const row of rows) {
      ws.addRow({
        codigo: row.codigo ?? '',
        titular: '', // TODO: obtener titular
        tour: row.tour_nombre,
        fecha_salida: row.fecha_salida,
        estado: row.estado,
        estado_pago: row.estado_pago,
        total_usd: row.total_usd,
        pasajeros: row.pasajeros,
        creada_en: row.creado_en,
      });
    }
  }

  private async hojaTours(wb: Workbook, _filtros: Record<string, unknown>) {
    const ws = wb.addWorksheet('Tours');
    ws.columns = [
      { header: 'Nombre', key: 'nombre', width: 30 },
      { header: 'Tipo', key: 'tipo', width: 15 },
      { header: 'Estado', key: 'estado', width: 15 },
      { header: 'Descripción', key: 'descripcion', width: 50 },
    ];

    const tours = await this.ds.getRepository('Tour').find({ order: { nombre: 'ASC' } });
    for (const tour of tours) {
      ws.addRow({
        nombre: tour.nombre,
        tipo: tour.tipo,
        estado: tour.estado,
        descripcion: tour.descripcion ?? '',
      });
    }
  }

  private async hojaPasajerosTour(wb: Workbook, filtros: Record<string, unknown>) {
    const fechaTourId = filtros.fecha_tour_id as string;
    if (!fechaTourId) throw ApiError.validacion('fecha_tour_id es requerido');

    const ws = wb.addWorksheet('Pasajeros');
    ws.columns = [
      { header: 'Nombre', key: 'nombre', width: 30 },
      { header: 'Categoría', key: 'categoria', width: 15 },
      { header: 'Documento', key: 'documento', width: 15 },
      { header: 'Titular', key: 'titular', width: 10 },
      { header: 'Reserva', key: 'reserva', width: 15 },
      { header: 'Punto de salida', key: 'punto_salida', width: 34 },
    ];

    const d = this.ds.options.type as string;
    const rows = await this.ds.query(
      `SELECT p.nombre, p.categoria, p.documento_ultimos4, p.es_titular, p.respuestas,
              r.codigo, r.respuestas_globales
       FROM pasajero p
       JOIN reserva r ON r.id = p.reserva_id
       WHERE r.fecha_tour_id = ${ph(d, 0)}
       ORDER BY p.orden`,
      [fechaTourId],
    );
    const puntos = await this.mapaPuntos();

    for (const row of rows) {
      ws.addRow({
        nombre: row.nombre,
        categoria: row.categoria,
        documento: row.documento_ultimos4 ? `***${row.documento_ultimos4}` : '',
        titular: row.es_titular ? 'Sí' : 'No',
        reserva: row.codigo ?? '',
        punto_salida: this.puntoDeRespuestas(row, puntos),
      });
    }
  }

  /** clave → "Nombre (hora)" del catálogo global de puntos de salida. */
  private async mapaPuntos(): Promise<Map<string, string>> {
    const filas = await this.ds.query(`SELECT clave, nombre, hora FROM punto_salida`);
    return new Map(
      filas.map((f: { clave: string; nombre: string; hora: string }) => [f.clave, `${f.nombre} (${f.hora})`]),
    );
  }

  /** Respuestas persistidas: objeto o JSON string según el driver. */
  private comoObjeto(valor: unknown): Record<string, unknown> {
    if (valor && typeof valor === 'object') return valor as Record<string, unknown>;
    if (typeof valor === 'string' && valor) {
      try {
        const obj = JSON.parse(valor);
        return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    }
    return {};
  }

  /**
   * Punto de salida de un pasajero: el suyo si lo definió (salidas
   * personalizadas por miembro), si no el global de la reserva.
   */
  private puntoDeRespuestas(row: Record<string, unknown>, puntos: Map<string, string>): string {
    const propias = this.comoObjeto(row.respuestas);
    const globales = this.comoObjeto(row.respuestas_globales);
    const clave = [propias['punto_abordaje'], globales['punto_abordaje']].find((v) => typeof v === 'string' && v);
    if (!clave) return '';
    const claveStr = String(clave);
    if (claveStr === 'caracas') return 'Caracas — punto por confirmar';
    return puntos.get(claveStr) ?? claveStr.replace(/_/g, ' ');
  }

  private async hojaClientes(wb: Workbook, filtros: Record<string, unknown>) {
    const ws = wb.addWorksheet('Clientes');
    ws.columns = [
      { header: 'Nombre', key: 'nombre', width: 30 },
      { header: 'Reservas', key: 'reservas', width: 10 },
      { header: 'Primera Reserva', key: 'primera', width: 15 },
      { header: 'Última Reserva', key: 'ultima', width: 15 },
      { header: 'Anonymized', key: 'anonimizado', width: 12 },
    ];

    const d = this.ds.options.type as string;
    const condiciones: string[] = [];
    const params: unknown[] = [];

    if (filtros.fecha_desde) {
      condiciones.push(`c.creado_en >= ${ph(d, params.length)}`);
      params.push(filtros.fecha_desde);
    }
    if (filtros.fecha_hasta) {
      condiciones.push(`c.creado_en <= ${ph(d, params.length)}`);
      params.push(filtros.fecha_hasta);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const rows = await this.ds.query(
      `SELECT c.nombre_ultimo as nombre,
              COUNT(r.id) as reservas,
              MIN(r.creado_en) as primera,
              MAX(r.creado_en) as ultima,
              c.anonimizado_en
       FROM cliente c
       LEFT JOIN reserva r ON r.cliente_id = c.id
       ${where}
       GROUP BY c.id
       ORDER BY c.nombre_ultimo`,
      params,
    );

    for (const row of rows) {
      ws.addRow({
        nombre: row.nombre,
        reservas: row.reservas,
        primera: row.primera,
        ultima: row.ultima,
        anonimizado: row.anonimizado_en ? 'Sí' : 'No',
      });
    }
  }

  private async hojaPagos(wb: Workbook, filtros: Record<string, unknown>) {
    const ws = wb.addWorksheet('Pagos');
    ws.columns = [
      { header: 'Reserva', key: 'reserva', width: 15 },
      { header: 'Método', key: 'metodo', width: 20 },
      { header: 'Monto', key: 'monto', width: 12 },
      { header: 'Moneda', key: 'moneda', width: 10 },
      { header: 'Estado', key: 'estado', width: 15 },
      { header: 'Fecha Pago', key: 'fecha_pago', width: 15 },
      { header: 'Referencia', key: 'referencia', width: 20 },
    ];

    const d = this.ds.options.type as string;
    const condiciones: string[] = [];
    const params: unknown[] = [];

    if (filtros.estado) {
      condiciones.push(`p.estado = ${ph(d, params.length)}`);
      params.push(filtros.estado);
    }
    if (filtros.fecha_desde) {
      condiciones.push(`p.fecha_pago >= ${ph(d, params.length)}`);
      params.push(filtros.fecha_desde);
    }
    if (filtros.fecha_hasta) {
      condiciones.push(`p.fecha_pago <= ${ph(d, params.length)}`);
      params.push(filtros.fecha_hasta);
    }

    const where = condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '';
    const rows = await this.ds.query(
      `SELECT p.monto, p.moneda, p.estado, p.fecha_pago, p.referencia,
              r.codigo as reserva_codigo, m.nombre as metodo_nombre
       FROM pago p
       JOIN reserva r ON r.id = p.reserva_id
       JOIN metodo_pago m ON m.id = p.metodo_id
       ${where}
       ORDER BY p.creado_en DESC
       LIMIT 10000`,
      params,
    );

    for (const row of rows) {
      ws.addRow({
        reserva: row.reserva_codigo ?? '',
        metodo: row.metodo_nombre,
        monto: row.monto,
        moneda: row.moneda,
        estado: row.estado,
        fecha_pago: row.fecha_pago,
        referencia: row.referencia ?? '',
      });
    }
  }

  /**
   * Manifiesto de una salida: una fila por pasajero de reservas no
   * canceladas, con la **cédula completa y la fecha de nacimiento en claro**
   * (documento interno de la agencia; la exportación ya queda auditada con
   * solicitante y fecha). Mismo diseño que las hojas de cocina: título con
   * la salida, encabezado con color, cebra y total.
   */
  private async hojaManifest(wb: Workbook, filtros: Record<string, unknown>) {
    const fechaTourId = filtros.fecha_tour_id as string;
    if (!fechaTourId) throw ApiError.validacion('fecha_tour_id es requerido');

    const d = this.ds.options.type as string;
    const [salida] = await this.ds.query(
      `SELECT t.nombre AS tour, ft.fecha_salida, ft.hora_salida
       FROM fecha_tour ft
       JOIN tour t ON t.id = ft.tour_id
       WHERE ft.id = ${ph(d, 0)}`,
      [fechaTourId],
    );
    if (!salida) throw ApiError.noEncontrado('Salida');

    const rows = await this.ds.query(
      `SELECT p.orden, p.nombre, p.categoria, p.tipo_doc, p.documento_enc, p.fecha_nacimiento_enc,
              p.es_titular, p.telefono, p.respuestas, r.codigo, r.respuestas_globales
       FROM pasajero p
       JOIN reserva r ON r.id = p.reserva_id
       WHERE r.fecha_tour_id = ${ph(d, 0)} AND r.estado != 'cancelada'
       ORDER BY r.codigo, p.orden`,
      [fechaTourId],
    );
    const puntos = await this.mapaPuntos();

    const ws = wb.addWorksheet('Manifest');
    const TOTAL_COLUMNAS = 9;
    [8, 30, 15, 18, 18, 10, 15, 16, 34].forEach((ancho, indice) => {
      ws.getColumn(indice + 1).width = ancho;
    });

    const bordeSuave = { style: 'thin' as const, color: { argb: BORDE_SUAVE } };
    const estiloTitulo = {
      font: { bold: true, size: 14, color: { argb: TINTA_BLANCA } },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_TITULO } },
      alignment: { vertical: 'middle' as const },
    };
    const estiloEncabezado = {
      font: { bold: true, color: { argb: TINTA_BLANCA } },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_TITULO } },
      border: { bottom: { style: 'medium' as const, color: { argb: RELLENO_TITULO } } },
    };
    const estiloTotal = {
      font: { bold: true },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_TOTAL } },
      border: { top: bordeSuave },
    };

    const fecha = String(salida.fecha_salida ?? '');
    const fechaLegible = this.fechaLegible(fecha);
    const titulo = `Manifiesto · ${salida.tour} · ${fechaLegible} · ${horaLegible(String(salida.hora_salida ?? ''))}`;
    const ultimaColumna = String.fromCharCode(64 + TOTAL_COLUMNAS);

    const filaTitulo = ws.addRow([titulo]);
    ws.mergeCells(`A${filaTitulo.number}:${ultimaColumna}${filaTitulo.number}`);
    filaTitulo.height = 24;
    for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaTitulo.getCell(c).style = estiloTitulo;

    const filaEncabezado = ws.addRow([
      'Orden',
      'Nombre',
      'Categoría',
      'Documento',
      'Fecha de nacimiento',
      'Titular',
      'Reserva',
      'Teléfono',
      'Punto de salida',
    ]);
    for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaEncabezado.getCell(c).style = estiloEncabezado;

    rows.forEach((row, indice) => {
      const fila = ws.addRow([
        row.orden,
        String(row.nombre ?? ''),
        CATEGORIAS_LEGIBLES[String(row.categoria ?? '')] ?? String(row.categoria ?? ''),
        this.documentoLegible(row.tipo_doc, descifrarONull(row.documento_enc)),
        this.fechaLegible(descifrarONull(row.fecha_nacimiento_enc)),
        row.es_titular ? 'Sí' : 'No',
        String(row.codigo ?? ''),
        String(row.telefono ?? ''),
        this.puntoDeRespuestas(row, puntos),
      ]);
      if (indice % 2 === 1) {
        for (let c = 1; c <= TOTAL_COLUMNAS; c++) {
          fila.getCell(c).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: RELLENO_CEBRA },
          };
        }
      }
    });

    const filaTotal = ws.addRow([`Total de pasajeros: ${rows.length}`]);
    ws.mergeCells(`A${filaTotal.number}:${ultimaColumna}${filaTotal.number}`);
    for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaTotal.getCell(c).style = estiloTotal;

    ws.autoFilter = {
      from: { row: 2, column: 1 },
      to: { row: 2 + rows.length, column: TOTAL_COLUMNAS },
    };
    ws.views = [{ state: 'frozen', ySplit: 2 }];
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1 };
  }

  /** "V-12345678" para documentos tipados; el resto va tal cual. */
  private documentoLegible(tipo: unknown, documento: string): string {
    if (!documento) return '';
    const t = String(tipo ?? '').toUpperCase();
    return t === 'V' || t === 'E' || t === 'P' ? `${t}-${documento}` : documento;
  }

  /** "2026-12-20" → "20/12/2026" (ISO legible para el manifiesto). */
  private fechaLegible(iso: string): string {
    const texto = String(iso ?? '');
    const [anio, mes, dia] = texto.split('-');
    return anio && mes && dia ? `${dia}/${mes}/${anio}` : texto;
  }

  /**
   * Libro de cocina de una salida: hoja **Resumen** con el conteo por
   * opción y hoja **Detalle** con una fila por pasajero (comidas, punto de
   * salida, teléfono y alergias). El detalle incluye a todos los pasajeros
   * de reservas no canceladas —quien no eligió queda como «Sin selección»—
   * para que cocina vea la salida completa.
   */
  private async hojasCocina(wb: Workbook, filtros: Record<string, unknown>) {
    const fechaTourId = filtros.fecha_tour_id as string;
    if (!fechaTourId) throw ApiError.validacion('fecha_tour_id es requerido');

    const d = this.ds.options.type as string;
    const [salida] = await this.ds.query(
      `SELECT t.nombre AS tour, ft.fecha_salida, ft.hora_salida
       FROM fecha_tour ft
       JOIN tour t ON t.id = ft.tour_id
       WHERE ft.id = ${ph(d, 0)}`,
      [fechaTourId],
    );
    if (!salida) throw ApiError.noEncontrado('Salida');

    const rows = await this.ds.query(
      `SELECT p.nombre, p.categoria, p.telefono, p.respuestas, p.es_titular,
              r.codigo, r.form_version_id, r.respuestas_globales
       FROM pasajero p
       JOIN reserva r ON r.id = p.reserva_id
       WHERE r.fecha_tour_id = ${ph(d, 0)} AND r.estado != 'cancelada'
       ORDER BY r.codigo, p.orden`,
      [fechaTourId],
    );

    // Campos de comida por versión del formulario, con la etiqueta de cada
    // opción para traducir los valores guardados.
    const versiones = await this.ds.query(
      `SELECT v.id, v.definicion
       FROM tour_form_version v
       JOIN fecha_tour f ON f.tour_id = v.tour_id
       WHERE f.id = ${ph(d, 0)}`,
      [fechaTourId],
    );
    const comidaPorVersion = new Map<string, CampoComidaExport[]>();
    for (const version of versiones) {
      const definicion =
        typeof version.definicion === 'string' ? JSON.parse(version.definicion) : version.definicion;
      comidaPorVersion.set(String(version.id), this.camposComida(definicion?.campos));
    }

    const puntos = await this.mapaPuntos();
    const titulares = new Map<string, string>();
    for (const row of rows) {
      if (row.es_titular) titulares.set(String(row.codigo ?? ''), String(row.nombre ?? ''));
    }

    const datos = this.armarDatosCocina(salida, rows, comidaPorVersion, puntos, titulares);
    this.hojaResumenCocina(wb, datos);
    this.hojaDetalleCocina(wb, datos);
  }

  /**
   * Campos de comida de una definición de formulario: los marcados con
   * `grupo: 'comida'` (o los ids legados `almuerzo`/`menu_infantil`) más
   * los que el id delata como desayuno (`sabor|desayuno|empanada`), para
   * no perder formularios ya publicados.
   */
  private camposComida(definicionCampos: unknown): CampoComidaExport[] {
    const campos = Array.isArray(definicionCampos) ? definicionCampos : [];
    const resultado: CampoComidaExport[] = [];
    for (const bruto of campos) {
      const campo = bruto as CampoDef;
      if (!campo || typeof campo.id !== 'string' || !campo.id) continue;
      const esDesayuno = /sabor|desayuno|empanada/i.test(campo.id);
      if (!esDesayuno && !esCampoComida(campo)) continue;
      const etiquetas = new Map<string, string>();
      for (const opcion of Array.isArray(campo.opciones) ? campo.opciones : []) {
        if (typeof opcion?.valor === 'string') {
          etiquetas.set(opcion.valor, String(opcion.label ?? opcion.valor));
        }
      }
      const rol: RolComida = esDesayuno
        ? 'desayuno'
        : campo.id === 'almuerzo'
          ? 'almuerzo'
          : campo.id === 'menu_infantil'
            ? 'menu_infantil'
            : 'extra';
      resultado.push({ id: campo.id, label: String(campo.label ?? campo.id), rol, etiquetas });
    }
    return resultado;
  }

  /** Valores guardados de un campo de comida como lista de strings. */
  private valoresComida(valor: unknown): string[] {
    const lista = Array.isArray(valor) ? valor : [valor];
    return lista
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
  }

  /**
   * Arma el modelo compartido por ambas hojas: columnas y filas del
   * detalle, y los bloques de conteo del resumen.
   */
  private armarDatosCocina(
    salida: { tour: string; fecha_salida: string; hora_salida: string },
    rows: Record<string, unknown>[],
    comidaPorVersion: Map<string, CampoComidaExport[]>,
    puntos: Map<string, string>,
    titulares: Map<string, string>,
  ): DatosCocina {
    const claveDe = (campo: CampoComidaExport) =>
      campo.rol === 'extra' ? `extra:${campo.id}` : campo.rol;

    // Campos menu_infantil / extra presentes en las versiones que usan las
    // reservas de la salida (el detalle muestra columna sólo si existen).
    const versionesUsadas = new Set(rows.map((r) => String(r.form_version_id ?? '')));
    let menuLabel: string | null = null;
    const extras = new Map<string, CampoComidaExport>();
    for (const versionId of versionesUsadas) {
      for (const campo of comidaPorVersion.get(versionId) ?? []) {
        if (campo.rol === 'menu_infantil') menuLabel ??= campo.label;
        else if (campo.rol === 'extra' && !extras.has(campo.id)) extras.set(campo.id, campo);
      }
    }

    const tituloBloque = new Map<string, string>([
      ['almuerzo', 'Almuerzos'],
      ['desayuno', 'Desayunos'],
    ]);
    const ordenClaves = ['almuerzo', 'desayuno'];
    if (menuLabel !== null) {
      tituloBloque.set('menu_infantil', menuLabel);
      ordenClaves.push('menu_infantil');
    }
    for (const campo of extras.values()) {
      const clave = `extra:${campo.id}`;
      tituloBloque.set(clave, campo.label);
      ordenClaves.push(clave);
    }

    // opción → cantidad y quiénes la eligieron (para que cocina sepa a quién
    // pedirle cada comida).
    const conteos = new Map<string, Map<string, { cantidad: number; quienes: string[] }>>();
    const sumar = (clave: string, opcion: string, quien: string) => {
      const mapa = conteos.get(clave) ?? new Map<string, { cantidad: number; quienes: string[] }>();
      const entrada = mapa.get(opcion) ?? { cantidad: 0, quienes: [] };
      entrada.cantidad += 1;
      if (!entrada.quienes.includes(quien)) entrada.quienes.push(quien);
      mapa.set(opcion, entrada);
      conteos.set(clave, mapa);
    };

    const columnas: ColumnaCocina[] = [
      { header: 'Reserva', key: 'reserva', width: 15 },
      { header: 'Titular', key: 'titular', width: 28 },
      { header: 'Pasajero', key: 'pasajero', width: 28 },
      { header: 'Categoría', key: 'categoria', width: 14 },
      { header: 'Teléfono', key: 'telefono', width: 16 },
      { header: 'Punto de salida', key: 'punto', width: 34 },
      { header: 'Desayuno', key: 'desayuno', width: 26 },
      { header: 'Almuerzo', key: 'almuerzo', width: 26 },
    ];
    if (menuLabel !== null) columnas.push({ header: menuLabel, key: 'menu_infantil', width: 24 });
    for (const campo of extras.values()) {
      columnas.push({ header: campo.label, key: `extra:${campo.id}`, width: 24 });
    }
    columnas.push({ header: 'Alergias', key: 'alergias', width: 42, wrap: true });

    const filas: Record<string, unknown>[] = [];
    for (const row of rows) {
      const respuestas = this.comoObjeto(row.respuestas);
      const campos = comidaPorVersion.get(String(row.form_version_id ?? '')) ?? [];

      // clave de bloque → etiquetas elegidas por el pasajero.
      const codigo = String(row.codigo ?? '');
      const nombre = String(row.nombre ?? '');
      const quien = codigo ? `${nombre} (${codigo})` : nombre;
      const porClave = new Map<string, string[]>();
      for (const campo of campos) {
        const clave = claveDe(campo);
        const etiquetas = this.valoresComida(respuestas[campo.id]).map(
          (valor) => campo.etiquetas.get(valor) ?? valor,
        );
        if (etiquetas.length === 0) continue;
        porClave.set(clave, [...(porClave.get(clave) ?? []), ...etiquetas]);
        for (const etiqueta of etiquetas) sumar(clave, etiqueta, quien);
      }

      const celda = (clave: string) => {
        const valores = porClave.get(clave);
        return valores?.length ? valores.join(', ') : SIN_SELECCION;
      };

      const alergias = respuestas['detalle_alergias'];
      const fila: Record<string, unknown> = {
        reserva: codigo,
        titular: titulares.get(codigo) ?? '',
        pasajero: String(row.nombre ?? ''),
        categoria: CATEGORIAS_LEGIBLES[String(row.categoria ?? '')] ?? String(row.categoria ?? ''),
        telefono: String(row.telefono ?? ''),
        punto: this.puntoDeRespuestas(row, puntos),
        desayuno: celda('desayuno'),
        almuerzo: celda('almuerzo'),
        alergias: typeof alergias === 'string' ? alergias.trim() : '',
      };
      if (menuLabel !== null) fila['menu_infantil'] = celda('menu_infantil');
      for (const campo of extras.values()) fila[`extra:${campo.id}`] = celda(`extra:${campo.id}`);
      filas.push(fila);
    }

    const bloques: BloqueConteo[] = ordenClaves.map((clave) => {
      const filasConteo = [...(conteos.get(clave)?.entries() ?? [])]
        .map(([opcion, entrada]) => ({
          opcion,
          cantidad: entrada.cantidad,
          pasajeros: entrada.quienes.join(', '),
        }))
        .sort((a, b) => b.cantidad - a.cantidad || a.opcion.localeCompare(b.opcion, 'es'));
      return {
        titulo: tituloBloque.get(clave) ?? clave,
        filas: filasConteo,
        total: filasConteo.reduce((suma, f) => suma + f.cantidad, 0),
      };
    });

    const fecha = String(salida.fecha_salida ?? '');
    const [anio, mes, dia] = fecha.split('-');
    const fechaLegible = anio && mes && dia ? `${dia}/${mes}/${anio}` : fecha;
    return {
      titulo: `Cocina · ${salida.tour} · ${fechaLegible} · ${horaLegible(String(salida.hora_salida ?? ''))}`,
      columnas,
      filas,
      bloques,
    };
  }

  private hojaResumenCocina(wb: Workbook, datos: DatosCocina) {
    const ws: Worksheet = wb.addWorksheet('Resumen');
    const TOTAL_COLUMNAS = 3;
    ws.getColumn(1).width = 30;
    ws.getColumn(2).width = 10;
    ws.getColumn(3).width = 70;

    const bordeSuave = { style: 'thin' as const, color: { argb: BORDE_SUAVE } };
    const estiloTitulo = {
      font: { bold: true, size: 14, color: { argb: TINTA_BLANCA } },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_TITULO } },
      alignment: { vertical: 'middle' as const },
    };
    const estiloSeccion = {
      font: { bold: true, color: { argb: TINTA_BLANCA } },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_SECCION } },
    };
    const estiloEncabezado = {
      font: { bold: true, color: { argb: TINTA_BLANCA } },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_TITULO } },
      border: { bottom: { style: 'medium' as const, color: { argb: RELLENO_TITULO } } },
    };
    const estiloTotal = {
      font: { bold: true },
      fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: RELLENO_TOTAL } },
      border: { top: bordeSuave },
    };

    const filaTitulo = ws.addRow([datos.titulo, '', '']);
    ws.mergeCells(`A${filaTitulo.number}:C${filaTitulo.number}`);
    filaTitulo.height = 24;
    ws.getCell('A1').style = estiloTitulo;

    for (const bloque of datos.bloques) {
      const filaSeccion = ws.addRow([bloque.titulo.toUpperCase(), '', '']);
      ws.mergeCells(`A${filaSeccion.number}:C${filaSeccion.number}`);
      for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaSeccion.getCell(c).style = estiloSeccion;

      const filaEncabezado = ws.addRow(['Opción', 'Cantidad', 'Pasajeros']);
      for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaEncabezado.getCell(c).style = estiloEncabezado;

      bloque.filas.forEach((fila, indice) => {
        const row = ws.addRow([fila.opcion, fila.cantidad, fila.pasajeros]);
        row.getCell(2).alignment = { horizontal: 'right' };
        row.getCell(3).alignment = { wrapText: true, vertical: 'top' };
        if (indice % 2 === 1) {
          for (let c = 1; c <= TOTAL_COLUMNAS; c++) {
            row.getCell(c).fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: RELLENO_CEBRA },
            };
          }
        }
      });

      const filaTotal = ws.addRow(['Total', bloque.total, '']);
      filaTotal.getCell(2).alignment = { horizontal: 'right' };
      for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaTotal.getCell(c).style = estiloTotal;
    }

    ws.autoFilter = {
      from: { row: 3, column: 1 },
      to: { row: ws.rowCount, column: TOTAL_COLUMNAS },
    };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1 };
  }

  private hojaDetalleCocina(wb: Workbook, datos: DatosCocina) {
    const ws: Worksheet = wb.addWorksheet('Detalle');
    ws.columns = datos.columnas.map((columna) => ({
      header: columna.header,
      key: columna.key,
      width: columna.width,
    }));

    const encabezado = ws.getRow(1);
    encabezado.height = 28;
    for (let c = 1; c <= datos.columnas.length; c++) {
      const columna = datos.columnas[c - 1];
      encabezado.getCell(c).style = {
        font: { bold: true, color: { argb: TINTA_BLANCA } },
        fill: {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: RELLENO_TITULO },
        },
        alignment: { vertical: 'middle', wrapText: columna.wrap === true },
        border: { bottom: { style: 'medium', color: { argb: RELLENO_TITULO } } },
      };
    }

    const columnaAlergias = datos.columnas.findIndex((columna) => columna.key === 'alergias') + 1;
    datos.filas.forEach((fila, indice) => {
      const row = ws.addRow(fila);
      if (columnaAlergias > 0) {
        row.getCell(columnaAlergias).alignment = { wrapText: true, vertical: 'top' };
      }
      if (indice % 2 === 1) {
        for (let c = 1; c <= datos.columnas.length; c++) {
          row.getCell(c).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: RELLENO_CEBRA },
          };
        }
      }
    });

    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: ws.rowCount, column: datos.columnas.length },
    };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1 };
  }

  private async outbox(tipo: string, payload: Record<string, unknown>) {
    const d = this.ds.options.type as string;
    await this.ds.query(
      `INSERT INTO outbox_evento (tipo, payload, estado, intentos, proximo_intento, creado_en)
       VALUES (${ph(d, 0)}, ${ph(d, 1)}, 'pendiente', 0, ${ph(d, 2)}, ${ph(d, 3)})`,
      [tipo, JSON.stringify(payload), new Date().toISOString(), new Date().toISOString()],
    );
  }

  private validarFiltros(tipo: TipoExportacion, filtros: Record<string, unknown>) {
    if ((tipo === 'pasajeros_tour' || tipo === 'manifest' || tipo === 'cocina') && !filtros.fecha_tour_id) {
      throw ApiError.validacion('fecha_tour_id es requerido para este tipo de exportación');
    }
  }
}
