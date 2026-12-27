import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { OUTBOX_PORT, type OutboxOps, type OutboxPort } from '../../common/outbox.port';
import { OutboxLegacy } from '../../common/infrastructure/outbox.legacy';
import { DataSource, Repository } from 'typeorm';
import { Workbook, Worksheet } from 'exceljs';
import { AppConfig } from '../../config/configuration';
import {
  Exportacion,
  TipoExportacion,
} from '../../database/entities';
import { DomainError } from '../../common/errors';
import { afectados, ph } from '../../common/sql.util';
import { descifrarONull } from '../../common/datos-sensibles';
import { ArchivosService } from '../archivos/archivos.service';
import { UsuarioActual } from '../../common/decorators/current-user.decorator';
import { Rol } from '../../common/decorators/roles.decorator';
import { type CampoDef, type MomentoComida, esCampoComida, horaLegible } from '../reservas/domain/tipos';
import { asignarRolesCobro } from '../reservas/domain/precio';
import { CATEGORIA_A_FE } from '../serializacion/serializers';

const TIPOS_VALIDOS: TipoExportacion[] = [
  'reservas',
  'tours',
  'pasajeros_tour',
  'clientes',
  'pagos',
  'manifest',
  'cocina',
];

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

type RolComida = 'desayuno' | 'almuerzo' | 'cena' | 'menu_infantil' | 'extra';

interface ComidaDia {
  momento: MomentoComida;
  dia: number;
}

interface CampoComidaExport {
  id: string;
  label: string;
  rol: RolComida;
  /** Presente cuando el campo pide la comida de un día concreto del viaje. */
  comida?: ComidaDia;
  etiquetas: Map<string, string>;
}

const ORDEN_MOMENTO: Record<MomentoComida, number> = { desayuno: 0, almuerzo: 1, cena: 2 };
const MOMENTO_LEGIBLE: Record<MomentoComida, string> = {
  desayuno: 'Desayuno',
  almuerzo: 'Almuerzo',
  cena: 'Cena',
};
const MOMENTO_PLURAL: Record<MomentoComida, string> = {
  desayuno: 'Desayunos',
  almuerzo: 'Almuerzos',
  cena: 'Cenas',
};

/** 1 → A, 27 → AA (para merges del manifiesto con más de 26 columnas). */
function letraColumna(indice: number): string {
  let resto = indice;
  let texto = '';
  while (resto > 0) {
    resto -= 1;
    texto = String.fromCharCode(65 + (resto % 26)) + texto;
    resto = Math.floor(resto / 26);
  }
  return texto;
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
    @Inject(OUTBOX_PORT) private readonly outboxPort: OutboxPort,
    private readonly outboxLegacy: OutboxLegacy,
  ) {}

  /**
   * Solicita una exportación. Valida permisos y encola el job.
   */
  async solicitar(
    tipo: string,
    filtros: Record<string, unknown>,
    usuario: UsuarioActual,
  ): Promise<Exportacion> {
    if (!TIPOS_VALIDOS.includes(tipo as TipoExportacion)) {
      throw DomainError.validacion(`Tipo de exportación inválido: ${tipo}`);
    }
    const t = tipo as TipoExportacion;

    // Validar permisos
    const rolesPermitidos = PERMISOS_POR_TIPO[t];
    const tienePermiso = usuario.roles.some((r) => rolesPermitidos.includes(r));
    if (!tienePermiso) {
      throw DomainError.sinPermiso(`exportar ${t}`);
    }

    // Validar filtros requeridos
    this.validarFiltros(t, filtros);

    const exportacion = this.exportaciones.create({
      tipo: t,
      filtros,
      estado: 'en_cola',
      solicitada_por: usuario.id,
      intentos: 0,
    });
    const guardada = await this.exportaciones.save(exportacion);

    // Encolar job
    await this.outbox('exportacion.generar', { exportacion_id: guardada.id });

    this.logger.log(`Exportación ${guardada.id} (${t}) solicitada por ${usuario.id}`);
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
    if (!exportacion) throw DomainError.noEncontrado('Exportación');

    // Solo el solicitante o superadmin puede ver
    const esSuperadmin = usuario.roles.some((r) => r === 'superadmin' || r === 'administrador');
    if (!esSuperadmin && exportacion.solicitada_por !== usuario.id) {
      throw DomainError.sinPermiso('ver esta exportación');
    }

    return exportacion;
  }

  /**
   * Genera URL firmada para descarga.
   */
  async descargar(id: string, usuario: UsuarioActual): Promise<{ url: string; expira_en: Date }> {
    const exportacion = await this.obtener(id, usuario);
    
    if (exportacion.estado !== 'lista' || !exportacion.archivo_id) {
      throw DomainError.transicionInvalida('La exportación aún no está lista');
    }

    if (exportacion.expira_en && exportacion.expira_en < new Date()) {
      exportacion.estado = 'expirada';
      await this.exportaciones.save(exportacion);
      throw DomainError.transicionInvalida('La exportación ha expirado');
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
        throw DomainError.validacion(`Tipo de exportación no soportado: ${tipo}`);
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
    if (!fechaTourId) throw DomainError.validacion('fecha_tour_id es requerido');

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
    if (!fechaTourId) throw DomainError.validacion('fecha_tour_id es requerido');

    const d = this.ds.options.type as string;
    const [salida] = await this.ds.query(
      `SELECT t.nombre AS tour, ft.fecha_salida, ft.hora_salida, ft.unidad_precio
       FROM fecha_tour ft
       JOIN tour t ON t.id = ft.tour_id
       WHERE ft.id = ${ph(d, 0)}`,
      [fechaTourId],
    );
    if (!salida) throw DomainError.noEncontrado('Salida');

    const rows = await this.ds.query(
      `SELECT p.orden, p.nombre, p.categoria, p.tipo_doc, p.documento_enc, p.fecha_nacimiento_enc,
              p.es_titular, p.telefono, p.respuestas, p.rol_cobro, p.pareja_grupo,
              r.codigo, r.form_version_id, r.respuestas_globales
       FROM pasajero p
       JOIN reserva r ON r.id = p.reserva_id
       WHERE r.fecha_tour_id = ${ph(d, 0)} AND r.estado != 'cancelada'
       ORDER BY r.codigo, p.orden`,
      [fechaTourId],
    );
    const puntos = await this.mapaPuntos();

    // Columna "Pareja" sólo en salidas por_pareja: lee el rol persistido y
    // lo deriva por orden cuando falta (reservas aún en registro).
    const porPareja = String(salida.unidad_precio ?? 'por_persona') === 'por_pareja';
    const parejaDe = new Map<number, string>();
    if (porPareja) {
      const porReserva = new Map<string, { row: Record<string, unknown>; idx: number }[]>();
      rows.forEach((row: Record<string, unknown>, idx: number) => {
        const clave = String(row.codigo ?? '');
        porReserva.set(clave, [...(porReserva.get(clave) ?? []), { row, idx }]);
      });
      for (const grupo of porReserva.values()) {
        const roles = asignarRolesCobro(
          grupo.map((g) => ({ categoria: CATEGORIA_A_FE(String(g.row.categoria ?? '')) })),
          'por_pareja',
        );
        grupo.forEach((g, i) => {
          const rol = g.row.rol_cobro ?? roles[i]?.rol_cobro ?? null;
          const num = g.row.pareja_grupo ?? roles[i]?.pareja_grupo ?? null;
          parejaDe.set(
            g.idx,
            rol === 'pareja' ? `Pareja ${num}` : rol === 'individual' ? 'Individual' : '',
          );
        });
      }
    }

    // Comidas pedidas en el formulario de cada reserva: una columna por
    // día y momento («Día 1 · Almuerzo»…), en orden de viaje.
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
    const versionesUsadas = new Set(rows.map((r: { form_version_id?: string | null }) => String(r.form_version_id ?? '')));
    const camposUsados: CampoComidaExport[] = [];
    for (const versionId of versionesUsadas) {
      camposUsados.push(...(comidaPorVersion.get(String(versionId)) ?? []));
    }
    const { tagueadas, sueltas } = this.clavesComida(camposUsados);
    const presentes = new Set(sueltas);
    const extras = sueltas.filter((c) => c.startsWith('extra:'));
    const ordenComida = [...tagueadas];
    for (const clave of ['desayuno', 'almuerzo', 'menu_infantil', ...extras]) {
      if (presentes.has(clave)) ordenComida.push(clave);
    }
    const encabezadosComida = ordenComida.map((clave) =>
      this.encabezadoComida(clave, camposUsados),
    );

    const comidasDe = (row: Record<string, unknown>): string[] => {
      const respuestas = this.comoObjeto(row.respuestas);
      const campos = comidaPorVersion.get(String(row.form_version_id ?? '')) ?? [];
      const porClave = new Map<string, string[]>();
      for (const campo of campos) {
        const clave = this.claveComida(campo);
        const etiquetas = this.valoresComida(respuestas[campo.id]).map(
          (valor) => campo.etiquetas.get(valor) ?? valor,
        );
        if (etiquetas.length === 0) continue;
        porClave.set(clave, [...(porClave.get(clave) ?? []), ...etiquetas]);
      }
      return ordenComida.map((clave) => {
        const valores = porClave.get(clave);
        return valores?.length ? valores.join(', ') : SIN_SELECCION;
      });
    };

    const ws = wb.addWorksheet('Manifest');
    const TOTAL_COLUMNAS = 9 + (porPareja ? 1 : 0) + ordenComida.length;
    [8, 30, 15, ...(porPareja ? [12] : []), 18, 18, 10, 15, 16, 34, ...ordenComida.map(() => 22)].forEach((ancho, indice) => {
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
    const ultimaColumna = letraColumna(TOTAL_COLUMNAS);

    const filaTitulo = ws.addRow([titulo]);
    ws.mergeCells(`A${filaTitulo.number}:${ultimaColumna}${filaTitulo.number}`);
    filaTitulo.height = 24;
    for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaTitulo.getCell(c).style = estiloTitulo;

    const filaEncabezado = ws.addRow([
      'Orden',
      'Nombre',
      'Categoría',
      ...(porPareja ? ['Pareja'] : []),
      'Documento',
      'Fecha de nacimiento',
      'Titular',
      'Reserva',
      'Teléfono',
      'Punto de salida',
      ...encabezadosComida,
    ]);
    for (let c = 1; c <= TOTAL_COLUMNAS; c++) filaEncabezado.getCell(c).style = estiloEncabezado;

    rows.forEach((row: any, indice: number) => {
      const fila = ws.addRow([
        row.orden,
        String(row.nombre ?? ''),
        CATEGORIAS_LEGIBLES[String(row.categoria ?? '')] ?? String(row.categoria ?? ''),
        ...(porPareja ? [parejaDe.get(indice) ?? ''] : []),
        this.documentoLegible(row.tipo_doc, descifrarONull(row.documento_enc)),
        this.fechaLegible(descifrarONull(row.fecha_nacimiento_enc)),
        row.es_titular ? 'Sí' : 'No',
        String(row.codigo ?? ''),
        String(row.telefono ?? ''),
        this.puntoDeRespuestas(row, puntos),
        ...comidasDe(row),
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
    if (!fechaTourId) throw DomainError.validacion('fecha_tour_id es requerido');

    const d = this.ds.options.type as string;
    const [salida] = await this.ds.query(
      `SELECT t.nombre AS tour, ft.fecha_salida, ft.hora_salida
       FROM fecha_tour ft
       JOIN tour t ON t.id = ft.tour_id
       WHERE ft.id = ${ph(d, 0)}`,
      [fechaTourId],
    );
    if (!salida) throw DomainError.noEncontrado('Salida');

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

  /** Tag `comida` válido de un campo (`{momento, dia}`) o `null`. */
  private comidaValida(bruto: unknown): ComidaDia | null {
    if (!bruto || typeof bruto !== 'object') return null;
    const c = bruto as { momento?: unknown; dia?: unknown };
    if (c.momento !== 'desayuno' && c.momento !== 'almuerzo' && c.momento !== 'cena') return null;
    const dia = Number(c.dia);
    if (!Number.isInteger(dia) || dia < 1) return null;
    return { momento: c.momento, dia };
  }

  /** Clave de agrupación: `dia:N:momento` para campos por día, si no el rol. */
  private claveComida(campo: CampoComidaExport): string {
    if (campo.comida) return `dia:${campo.comida.dia}:${campo.comida.momento}`;
    return campo.rol === 'extra' ? `extra:${campo.id}` : campo.rol;
  }

  /**
   * Claves de comida ordenadas para columnas/bloques: primero las de día
   * (`dia:N:momento`, por día y desayuno→almuerzo→cena) y después las
   * sueltas en el orden legado del export.
   */
  private clavesComida(campos: CampoComidaExport[]): {
    tagueadas: string[];
    sueltas: string[];
  } {
    const porClave = new Map<string, ComidaDia>();
    const sueltas = new Set<string>();
    for (const campo of campos) {
      const clave = this.claveComida(campo);
      if (campo.comida) porClave.set(clave, campo.comida);
      else sueltas.add(clave);
    }
    const tagueadas = [...porClave.entries()]
      .sort(
        (a, b) =>
          a[1].dia - b[1].dia ||
          ORDEN_MOMENTO[a[1].momento] - ORDEN_MOMENTO[b[1].momento] ||
          a[0].localeCompare(b[0]),
      )
      .map(([clave]) => clave);
    return { tagueadas, sueltas: [...sueltas] };
  }

  /** Encabezado legible de una clave de comida. */
  private encabezadoComida(clave: string, campos: CampoComidaExport[]): string {
    const tag = /^dia:(\d+):(desayuno|almuerzo|cena)$/.exec(clave);
    if (tag) return `Día ${tag[1]} · ${MOMENTO_LEGIBLE[tag[2] as MomentoComida]}`;
    if (clave === 'desayuno') return 'Desayuno';
    if (clave === 'almuerzo') return 'Almuerzo';
    if (clave === 'menu_infantil') {
      return campos.find((c) => this.claveComida(c) === clave)?.label ?? clave;
    }
    if (clave.startsWith('extra:')) {
      const id = clave.slice('extra:'.length);
      return campos.find((c) => c.id === id)?.label ?? id;
    }
    return clave;
  }

  /** Título del bloque del Resumen para una clave de comida. */
  private tituloBloqueComida(clave: string, campos: CampoComidaExport[]): string {
    const tag = /^dia:(\d+):(desayuno|almuerzo|cena)$/.exec(clave);
    if (tag) return `Día ${tag[1]} · ${MOMENTO_PLURAL[tag[2] as MomentoComida]}`;
    if (clave === 'desayuno') return 'Desayunos';
    if (clave === 'almuerzo') return 'Almuerzos';
    const campo = campos.find((c) => this.claveComida(c) === clave);
    return campo?.label ?? clave;
  }

  /**
   * Campos de comida de una definición de formulario: los marcados con
   * `grupo: 'comida'` (o los ids legados `almuerzo`/`menu_infantil`), los
   * que llevan tag `comida` (desayuno/almuerzo/cena de un día) y los que
   * el id delata como desayuno (`sabor|desayuno|empanada`), para no perder
   * formularios ya publicados.
   */
  private camposComida(definicionCampos: unknown): CampoComidaExport[] {
    const campos = Array.isArray(definicionCampos) ? definicionCampos : [];
    const resultado: CampoComidaExport[] = [];
    for (const bruto of campos) {
      const campo = bruto as CampoDef;
      if (!campo || typeof campo.id !== 'string' || !campo.id) continue;
      const comida = this.comidaValida(campo.comida);
      const esDesayuno = !comida && /sabor|desayuno|empanada/i.test(campo.id);
      if (!comida && !esDesayuno && !esCampoComida(campo)) continue;
      const etiquetas = new Map<string, string>();
      for (const opcion of Array.isArray(campo.opciones) ? campo.opciones : []) {
        if (typeof opcion?.valor === 'string') {
          etiquetas.set(opcion.valor, String(opcion.label ?? opcion.valor));
        }
      }
      const rol: RolComida = comida
        ? comida.momento
        : esDesayuno
          ? 'desayuno'
          : campo.id === 'almuerzo'
            ? 'almuerzo'
            : campo.id === 'menu_infantil'
              ? 'menu_infantil'
              : 'extra';
      resultado.push({
        id: campo.id,
        label: String(campo.label ?? campo.id),
        rol,
        comida: comida ?? undefined,
        etiquetas,
      });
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
    const claveDe = (campo: CampoComidaExport) => this.claveComida(campo);

    // Campos de las versiones que usan las reservas de la salida (el
    // detalle muestra columna sólo si existen).
    const versionesUsadas = new Set(rows.map((r: { form_version_id?: string | null }) => String(r.form_version_id ?? '')));
    const camposUsados: CampoComidaExport[] = [];
    for (const versionId of versionesUsadas) {
      camposUsados.push(...(comidaPorVersion.get(versionId) ?? []));
    }
    const { tagueadas, sueltas } = this.clavesComida(camposUsados);
    const presentes = new Set(sueltas);
    const extras = sueltas.filter((c) => c.startsWith('extra:'));

    // Columnas del detalle: primero la base, luego las comidas —las de día
    // (Día N · Momento) y después las sueltas en el orden legado
    // (Desayuno, Almuerzo, menú infantil, extras)— y al final alergias.
    const ordenColumnas = [...tagueadas];
    for (const clave of ['desayuno', 'almuerzo', 'menu_infantil', ...extras]) {
      if (presentes.has(clave)) ordenColumnas.push(clave);
    }
    const columnas: ColumnaCocina[] = [
      { header: 'Reserva', key: 'reserva', width: 15 },
      { header: 'Titular', key: 'titular', width: 28 },
      { header: 'Pasajero', key: 'pasajero', width: 28 },
      { header: 'Categoría', key: 'categoria', width: 14 },
      { header: 'Teléfono', key: 'telefono', width: 16 },
      { header: 'Punto de salida', key: 'punto', width: 34 },
    ];
    for (const clave of ordenColumnas) {
      columnas.push({
        header: this.encabezadoComida(clave, camposUsados),
        key: clave,
        width: clave.startsWith('dia:') ? 22 : 26,
      });
    }
    columnas.push({ header: 'Alergias', key: 'alergias', width: 42, wrap: true });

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
        alergias: typeof alergias === 'string' ? alergias.trim() : '',
      };
      for (const clave of ordenColumnas) fila[clave] = celda(clave);
      filas.push(fila);
    }

    // Resumen: primero las comidas por día (orden de viaje) y después las
    // sueltas en el orden legado (Almuerzos, Desayunos, menú, extras).
    const ordenClaves = [...tagueadas];
    for (const clave of ['almuerzo', 'desayuno', 'menu_infantil', ...extras]) {
      if (presentes.has(clave)) ordenClaves.push(clave);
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
        titulo: this.tituloBloqueComida(clave, camposUsados),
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

  private outboxOps(): OutboxOps {
    return this.config.get('caFlags', { infer: true })?.OUTBOX_PORT
      ? this.outboxPort
      : this.outboxLegacy;
  }

  private outbox(tipo: string, payload: Record<string, unknown>) {
    return this.outboxOps().encolar(tipo, payload);
  }

  private validarFiltros(tipo: TipoExportacion, filtros: Record<string, unknown>) {
    if ((tipo === 'pasajeros_tour' || tipo === 'manifest' || tipo === 'cocina') && !filtros.fecha_tour_id) {
      throw DomainError.validacion('fecha_tour_id es requerido para este tipo de exportación');
    }
  }
}
