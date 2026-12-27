import type {
  AuditLog,
  FechaTour,
  MetodoPago,
  Pago,
  PlantillaTerminosVersion,
  Reserva,
  Tarifa,
  TasaCambio,
  Tour,
  TourFormVersion,
  Usuario,
} from '../../../database/entities';

export const DASHBOARD_GW = 'DASHBOARD_GW';
export const RESERVA_ADMIN_OPS = 'RESERVA_ADMIN_OPS';
export const CATALOGO_ADMIN_OPS = 'CATALOGO_ADMIN_OPS';
export const PAGOS_ADMIN_OPS = 'PAGOS_ADMIN_OPS';

export interface ResumenEstadoRow {
  estado: string;
  n: string | number;
  min_pendiente: string | Date | null;
}

export interface PagoAprobadoRow {
  reserva_id: string;
  monto: string | number;
  validado_en: string | Date | null;
}

/** Lecturas del panel principal (reservas/fechas/pagos/tours). */
export interface DashboardGateway {
  resumenPorEstado(): Promise<ResumenEstadoRow[]>;
  fechasPublicadas(): Promise<FechaTour[]>;
  pagosAprobadosDesde(desdeIso: string): Promise<PagoAprobadoRow[]>;
  porExpirar(limiteIso: string, take: number): Promise<Reserva[]>;
  toursPorIds(ids: string[]): Promise<Tour[]>;
  porConfirmar(take: number): Promise<Reserva[]>;
}

export interface PagoAlta {
  metodo_clave: string;
  monto: string;
  moneda?: string;
  fecha_pago?: string;
  referencia?: string;
  nota?: string;
}

export interface RespuestaCrearReserva {
  reserva: Reserva;
  enlace?: string | { url?: string; token?: string; expira_en?: string };
  whatsapp_url?: string;
  advertencias?: string[];
}

/** Ops pesadas del alta admin: delegadas al service para no duplicar lógica. */
export interface ReservaAdminOps {
  crearReservaBase(
    datos: { fecha_tour_id: string; referencia_interna?: string },
    usuarioId: string,
  ): Promise<RespuestaCrearReserva>;
  guardarPrecio(
    id: string,
    body: {
      motivo: string;
      justificacion?: string;
      lineas?: { id?: string; concepto: string; cantidad: number; precio_unit_usd: string }[];
      ajustes?: { id?: string; tipo: 'descuento' | 'recargo'; monto_usd: string; motivo: string }[];
    },
    usuarioId: string,
  ): Promise<Record<string, unknown>>;
  registrarPagoReserva(id: string, pago: PagoAlta, usuarioId: string): Promise<unknown>;
  reservaFe(r: Reserva): Promise<Record<string, unknown>>;
  buscarReserva(id: string): Promise<Reserva | null>;
  buscarMetodoActivo(clave: string): Promise<MetodoPago | null>;
}

export interface StatsSalidasTour {
  salidas_total: number;
  salidas_futuras: number;
  proxima_salida: string | null;
}

export interface ResultadoFechasMasivo {
  fechas: FechaTour[];
  creadas: number;
  actualizadas: number;
  tarifas_creadas: number;
}

export interface ResultadoPublicarFormulario {
  version: TourFormVersion;
  impacto: unknown;
}

/** Precarga en batch del contexto que `tourFe` necesita por fila. */
export interface PrecargaTours {
  puntos: unknown[];
  puntosPorTour: Map<string, unknown[]>;
  versionesForm: Map<string, TourFormVersion>;
  terminosPorPlantilla: Map<string, PlantillaTerminosVersion>;
}

/** Ops del catálogo (tours/fechas/tarifas/formularios): delegadas al service. */
export interface CatalogoAdminOps {
  // tours
  listarTours(f: Record<string, string | undefined>): Promise<{
    datos: Tour[];
    total: number;
    siguiente_cursor: string | null;
  }>;
  buscarTour(id: string): Promise<Tour | null>;
  buscarTourOrFail(id: string): Promise<Tour>;
  guardarTourEntidad(tour: Tour): Promise<Tour>;
  crearTourEntidad(datos: Partial<Tour>): Promise<Tour>;
  buscarTerminosVersion(id: string): Promise<PlantillaTerminosVersion | null>;
  precargarTours(tours: Tour[]): Promise<PrecargaTours>;
  tourFe(t: Tour, pre?: PrecargaTours): Promise<Record<string, unknown>>;
  statsSalidasPorTour(ids: string[]): Promise<Map<string, StatsSalidasTour>>;
  duplicarCatalogo(id: string, overrides: unknown, usuarioId: string): Promise<{ tour: Tour }>;
  documentoCatalogo(id: string): Promise<unknown>;
  guardarDocumentoCatalogo(
    id: string | null,
    body: unknown,
    usuarioId: string,
  ): Promise<{ tour: Tour; documento: unknown }>;
  cambiarEstadoTourSvc(id: string, estado: 'activo' | 'archivado', usuarioId: string): Promise<void>;
  formularioPlantillaCatalogo(tourId: string, usuarioId: string): Promise<unknown>;
  publicarFormularioSvc(tourId: string, usuarioId: string): Promise<ResultadoPublicarFormulario>;
  requisitosSvc(id: string): Promise<{ ok: boolean }[]>;
  guardarPuntosCatalogo(
    tourId: string,
    puntos: { clave: string; hora: string; confirmar_hora?: boolean }[],
  ): Promise<void>;
  exportarCatalogoSvc(): Promise<unknown>;
  auditar(datos: Partial<AuditLog>): Promise<void>;
  limpiarCacheForm(): void;
  // fechas
  fechasDeTour(tourId: string): Promise<FechaTour[]>;
  fechasTodas(): Promise<FechaTour[]>;
  fechasConCupos(fechas: FechaTour[]): Promise<Record<string, unknown>[]>;
  buscarFecha(id: string): Promise<FechaTour | null>;
  buscarFechaOrFail(id: string): Promise<FechaTour>;
  guardarFechaEntidad(fecha: FechaTour): Promise<FechaTour>;
  crearFechaEntidad(datos: Partial<FechaTour>): Promise<FechaTour>;
  fechaFe(f: FechaTour): Promise<Record<string, unknown>>;
  contarTarifas(fechaId: string): Promise<number>;
  copiarMatrizTarifas(tourId: string, fechaId: string): Promise<void>;
  cambiarEstadoFechaSvc(id: string, accion: string, usuarioId: string, motivo?: string): Promise<void>;
  sobrecupoSvc(id: string, datos: { cantidad: number; motivo: string }, usuarioId: string): Promise<void>;
  fechasMasivoCatalogo(tourId: string, body: unknown): Promise<ResultadoFechasMasivo>;
  // tarifas
  tarifasDeFechas(fechaIds: string[]): Promise<Tarifa[]>;
  buscarTarifa(id: string): Promise<Tarifa | null>;
  guardarTarifaEntidad(t: Tarifa): Promise<Tarifa>;
  crearTarifaEntidad(datos: Partial<Tarifa>): Promise<Tarifa>;
  eliminarTarifaEntidad(id: string): Promise<void>;
  // formularios
  ultimasVersionesForm(): Promise<Map<string, TourFormVersion>>;
  versionesFormDeTour(tourId: string): Promise<TourFormVersion[]>;
  buscarVersionBorrador(tourId: string): Promise<TourFormVersion | null>;
  maxVersionForm(tourId: string): Promise<number>;
  guardarVersionForm(v: TourFormVersion): Promise<TourFormVersion>;
  crearVersionForm(datos: Partial<TourFormVersion>): Promise<TourFormVersion>;
}

/** Precarga en batch del contexto que `reservaFe` necesita por fila. */
export interface PrecargaReservas {
  fechas: Map<string, FechaTour>;
  tours: Map<string, Tour>;
  pasajeros: Map<string, unknown[]>;
  firmas: Map<string, unknown>;
  vouchers: Map<string, unknown>;
  ajustes: Map<string, unknown[]>;
  lineas: Map<string, unknown[]>;
  promos: Map<string, unknown>;
}

export interface DatosReembolso {
  monto_usd: number;
  metodo: string;
  motivo: string;
  fecha: string;
}

/** Ops de pagos del panel: lecturas directas + helpers delegados al service. */
export interface PagosAdminOps {
  listarPagos(f: Record<string, string | undefined>): Promise<{
    rows: Pago[];
    total: number;
    limite: number;
    cursor: number;
  }>;
  buscarPago(id: string): Promise<Pago | null>;
  buscarReserva(id: string): Promise<Reserva | null>;
  reservasPorIds(ids: string[]): Promise<Reserva[]>;
  buscarMetodo(clave: string, soloActivos?: boolean): Promise<MetodoPago | null>;
  buscarUsuario(id: string): Promise<Usuario | null>;
  tasaVigente(): Promise<TasaCambio | null>;
  buscarPagoDuplicado(metodoClave: string, refNorm: string, excluirReservaId: string): Promise<Pago | null>;
  crearPago(datos: Partial<Pago>): Promise<Pago>;
  // helpers delegados (reservaFe/pagoFe/recibo/precarga)
  clavesMetodo(): Promise<Map<string, string>>;
  pagoFe(p: Pago, claves?: Map<string, string>): Promise<Record<string, unknown>>;
  reservaFe(r: Reserva, opts?: { pre?: PrecargaReservas }): Promise<Record<string, unknown>>;
  precargarReservas(reservas: Reserva[]): Promise<PrecargaReservas>;
  generarRecibo(pagoId: string): Promise<void>;
  urlRecibo(pagoId: string): Promise<unknown>;
  // servicios de dominio
  anularPago(id: string, motivo: string, usuarioId: string): Promise<void>;
  recalcularEstadoPago(reservaId: string): Promise<void>;
  registrarReembolso(id: string, datos: DatosReembolso, usuarioId: string): Promise<unknown>;
  confirmarPagoTransicion(reservaId: string, usuarioId: string, motivo: string): Promise<void>;
  procesarVoucher(reservaId: string): Promise<void>;
}
