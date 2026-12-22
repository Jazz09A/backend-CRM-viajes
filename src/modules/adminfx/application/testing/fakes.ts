import type { FechaTour, MetodoPago, Pago, PlantillaTerminosVersion, Reserva, Tarifa, TasaCambio, Tour, TourFormVersion, Usuario } from '../../../../database/entities';
import type { CatalogoAdminOps, DashboardGateway, DatosReembolso, PagoAprobadoRow, PagoAlta, PagosAdminOps, ReservaAdminOps, RespuestaCrearReserva, ResumenEstadoRow } from '../ports';

export class DashboardFake implements DashboardGateway {
  resumen: ResumenEstadoRow[] = [];
  fechas: FechaTour[] = [];
  pagosAprobados: PagoAprobadoRow[] = [];
  expiran: Reserva[] = [];
  tours: Tour[] = [];
  confirmar: Reserva[] = [];

  resumenPorEstado() {
    return Promise.resolve(this.resumen);
  }
  fechasPublicadas() {
    return Promise.resolve(this.fechas);
  }
  pagosAprobadosDesde(desdeIso: string) {
    const d = new Date(desdeIso).getTime();
    return Promise.resolve(
      this.pagosAprobados.filter((p) => p.validado_en && new Date(p.validado_en).getTime() >= d),
    );
  }
  porExpirar(limiteIso: string, take: number) {
    const lim = new Date(limiteIso).getTime();
    const cerrados = new Set(['confirmada', 'completada', 'cancelada', 'expirada']);
    return Promise.resolve(
      this.expiran
        .filter((r) => r.expira_en && new Date(r.expira_en).getTime() < lim && !cerrados.has(r.estado))
        .sort((a, b) => new Date(a.expira_en!).getTime() - new Date(b.expira_en!).getTime())
        .slice(0, take),
    );
  }
  toursPorIds(ids: string[]) {
    const s = new Set(ids);
    return Promise.resolve(this.tours.filter((t) => s.has(t.id)));
  }
  porConfirmar(take: number) {
    return Promise.resolve(this.confirmar.slice(0, take));
  }
}

export class ReservaAdminOpsFake implements ReservaAdminOps {
  reservaBase: Reserva = { id: 'res-1', ref_corta: 'ABC123', version: 1 } as Reserva;
  respuestaBase: RespuestaCrearReserva = {
    reserva: { id: 'res-1', ref_corta: 'ABC123', version: 1 } as Reserva,
    enlace: { url: '/r/tok-1', token: 'tok-1', expira_en: '2027-01-01T00:00:00Z' },
    whatsapp_url: 'https://wa.me/123',
    advertencias: [],
  };
  metodos: MetodoPago[] = [{ id: 'met-1', clave: 'card', activo: true } as MetodoPago];
  llamadas: { op: string; args: unknown[] }[] = [];
  precioRet: Record<string, unknown> = { total_usd: '100.00' };

  crearReservaBase(datos: { fecha_tour_id: string; referencia_interna?: string }, usuarioId: string) {
    this.llamadas.push({ op: 'crearReservaBase', args: [datos, usuarioId] });
    return Promise.resolve(this.respuestaBase);
  }
  guardarPrecio(id: string, body: unknown, usuarioId: string) {
    this.llamadas.push({ op: 'guardarPrecio', args: [id, body, usuarioId] });
    return Promise.resolve(this.precioRet);
  }
  registrarPagoReserva(id: string, pago: PagoAlta, usuarioId: string) {
    this.llamadas.push({ op: 'registrarPagoReserva', args: [id, pago, usuarioId] });
    return Promise.resolve({ ok: true, pago_id: 'pago-1' });
  }
  reservaFe(r: Reserva) {
    this.llamadas.push({ op: 'reservaFe', args: [r] });
    return Promise.resolve({ id: r.id, ref_corta: r.ref_corta });
  }
  buscarReserva(id: string) {
    this.llamadas.push({ op: 'buscarReserva', args: [id] });
    return Promise.resolve({ ...this.reservaBase, id } as Reserva);
  }
  buscarMetodoActivo(clave: string) {
    return Promise.resolve(this.metodos.find((m) => m.clave === clave && m.activo) ?? null);
  }
}

export class CatalogoAdminOpsFake implements CatalogoAdminOps {
  tours: Tour[] = [];
  fechas: FechaTour[] = [];
  tarifas: Tarifa[] = [];
  terminosVersiones: PlantillaTerminosVersion[] = [];
  versionesForm: TourFormVersion[] = [];
  llamadas: { op: string; args: unknown[] }[] = [];
  cacheLimpios = 0;
  errorCambiarEstado?: { response?: { detalles?: { mensaje?: string }[] } };
  private seq = 0;

  private reg(op: string, args: unknown[] = []) {
    this.llamadas.push({ op, args });
  }

  listarTours() {
    this.reg('listarTours');
    return Promise.resolve({ datos: this.tours, total: this.tours.length, siguiente_cursor: null });
  }
  buscarTour(id: string) {
    return Promise.resolve(this.tours.find((t) => t.id === id) ?? null);
  }
  buscarTourOrFail(id: string) {
    const t = this.tours.find((x) => x.id === id);
    if (!t) return Promise.reject(new Error('not found'));
    return Promise.resolve(t);
  }
  guardarTourEntidad(tour: Tour) {
    const i = this.tours.findIndex((t) => t.id === tour.id);
    if (i >= 0) this.tours[i] = tour;
    return Promise.resolve(tour);
  }
  crearTourEntidad(datos: Partial<Tour>) {
    const t = { id: `tour-${++this.seq}`, ...datos } as Tour;
    this.tours.push(t);
    return Promise.resolve(t);
  }
  buscarTerminosVersion(id: string) {
    return Promise.resolve(this.terminosVersiones.find((v) => v.id === id) ?? null);
  }
  precargarTours() {
    this.reg('precargarTours');
    return Promise.resolve({ puntos: [], puntosPorTour: new Map(), versionesForm: new Map(), terminosPorPlantilla: new Map() });
  }
  tourFe(t: Tour) {
    this.reg('tourFe', [t.id]);
    return Promise.resolve({ id: t.id, nombre: t.nombre });
  }
  statsSalidasPorTour() {
    this.reg('statsSalidasPorTour');
    return Promise.resolve(new Map());
  }
  duplicarCatalogo(id: string) {
    this.reg('duplicarCatalogo', [id]);
    return Promise.resolve({ tour: { id: 'tour-clon' } as Tour });
  }
  documentoCatalogo(id: string) {
    this.reg('documentoCatalogo', [id]);
    return Promise.resolve({ tour_id: id });
  }
  guardarDocumentoCatalogo(id: string | null) {
    this.reg('guardarDocumentoCatalogo', [id]);
    return Promise.resolve({ tour: { id: id ?? 'tour-nuevo' } as Tour, documento: {} });
  }
  cambiarEstadoTourSvc(id: string, estado: string) {
    this.reg('cambiarEstadoTourSvc', [id, estado]);
    if (this.errorCambiarEstado) return Promise.reject(this.errorCambiarEstado);
    return Promise.resolve();
  }
  formularioPlantillaCatalogo(tourId: string) {
    this.reg('formularioPlantillaCatalogo', [tourId]);
    return Promise.resolve({});
  }
  publicarFormularioSvc(tourId: string) {
    this.reg('publicarFormularioSvc', [tourId]);
    return Promise.resolve({ version: { version: 3, estado: 'publicada' }, impacto: {} } as never);
  }
  requisitosSvc() {
    return Promise.resolve([{ ok: true }, { ok: true }]);
  }
  guardarPuntosCatalogo(tourId: string) {
    this.reg('guardarPuntosCatalogo', [tourId]);
    return Promise.resolve();
  }
  exportarCatalogoSvc() {
    this.reg('exportarCatalogoSvc');
    return Promise.resolve({ tours: [] });
  }
  auditar(datos: unknown) {
    this.reg('auditar', [datos]);
    return Promise.resolve();
  }
  limpiarCacheForm() {
    this.cacheLimpios++;
  }
  fechasDeTour(tourId: string) {
    return Promise.resolve(this.fechas.filter((f) => f.tour_id === tourId));
  }
  fechasTodas() {
    return Promise.resolve(this.fechas);
  }
  fechasConCupos(fechas: FechaTour[]) {
    this.reg('fechasConCupos');
    return Promise.resolve(fechas.map((f) => ({ id: f.id })));
  }
  buscarFecha(id: string) {
    return Promise.resolve(this.fechas.find((f) => f.id === id) ?? null);
  }
  buscarFechaOrFail(id: string) {
    const f = this.fechas.find((x) => x.id === id);
    if (!f) return Promise.reject(new Error('not found'));
    return Promise.resolve(f);
  }
  guardarFechaEntidad(fecha: FechaTour) {
    const i = this.fechas.findIndex((f) => f.id === fecha.id);
    if (i >= 0) this.fechas[i] = fecha;
    return Promise.resolve(fecha);
  }
  crearFechaEntidad(datos: Partial<FechaTour>) {
    const f = { id: `fecha-${++this.seq}`, ...datos } as FechaTour;
    this.fechas.push(f);
    return Promise.resolve(f);
  }
  fechaFe(f: FechaTour) {
    this.reg('fechaFe', [f.id]);
    return Promise.resolve({ id: f.id });
  }
  contarTarifas(fechaId: string) {
    return Promise.resolve(this.tarifas.filter((t) => t.fecha_tour_id === fechaId).length);
  }
  copiarMatrizTarifas(tourId: string, fechaId: string) {
    this.reg('copiarMatrizTarifas', [tourId, fechaId]);
    return Promise.resolve();
  }
  cambiarEstadoFechaSvc(id: string, accion: string, usuarioId: string, motivo?: string) {
    this.reg('cambiarEstadoFechaSvc', [id, accion, usuarioId, motivo]);
    return Promise.resolve();
  }
  sobrecupoSvc(id: string) {
    this.reg('sobrecupoSvc', [id]);
    return Promise.resolve();
  }
  fechasMasivoCatalogo(tourId: string) {
    this.reg('fechasMasivoCatalogo', [tourId]);
    return Promise.resolve({ fechas: [], creadas: 0, actualizadas: 0, tarifas_creadas: 0 });
  }
  tarifasDeFechas(fechaIds: string[]) {
    const s = new Set(fechaIds);
    return Promise.resolve(this.tarifas.filter((t) => s.has(t.fecha_tour_id)));
  }
  buscarTarifa(id: string) {
    return Promise.resolve(this.tarifas.find((t) => t.id === id) ?? null);
  }
  guardarTarifaEntidad(t: Tarifa) {
    const i = this.tarifas.findIndex((x) => x.id === t.id);
    if (i >= 0) this.tarifas[i] = t;
    return Promise.resolve(t);
  }
  crearTarifaEntidad(datos: Partial<Tarifa>) {
    const t = { id: `tarifa-${++this.seq}`, ...datos } as Tarifa;
    this.tarifas.push(t);
    return Promise.resolve(t);
  }
  eliminarTarifaEntidad(id: string) {
    this.tarifas = this.tarifas.filter((t) => t.id !== id);
    return Promise.resolve();
  }
  ultimasVersionesForm() {
    const m = new Map<string, TourFormVersion>();
    for (const v of this.versionesForm) if (!m.has(v.tour_id)) m.set(v.tour_id, v);
    return Promise.resolve(m);
  }
  versionesFormDeTour(tourId: string) {
    return Promise.resolve(this.versionesForm.filter((v) => v.tour_id === tourId));
  }
  buscarVersionBorrador(tourId: string) {
    return Promise.resolve(this.versionesForm.find((v) => v.tour_id === tourId && v.estado === 'borrador') ?? null);
  }
  maxVersionForm(tourId: string) {
    return Promise.resolve(Math.max(0, ...this.versionesForm.filter((v) => v.tour_id === tourId).map((v) => v.version)));
  }
  guardarVersionForm(v: TourFormVersion) {
    const i = this.versionesForm.findIndex((x) => x.id === v.id);
    if (i >= 0) this.versionesForm[i] = v;
    return Promise.resolve(v);
  }
  crearVersionForm(datos: Partial<TourFormVersion>) {
    const v = { id: `fv-${++this.seq}`, ...datos } as TourFormVersion;
    this.versionesForm.push(v);
    return Promise.resolve(v);
  }
}

export class PagosAdminOpsFake implements PagosAdminOps {
  pagos: Pago[] = [];
  reservas: Reserva[] = [];
  metodos: MetodoPago[] = [{ id: 'met-ef', clave: 'efectivo', activo: true } as MetodoPago];
  usuarios: Usuario[] = [{ id: 'u-1', nombre: 'Operadora' } as Usuario];
  tasa: TasaCambio | null = { tasa: '50' } as TasaCambio;
  llamadas: { op: string; args: unknown[] }[] = [];
  recibosGenerados: string[] = [];
  confirmaciones: string[] = [];
  vouchers: string[] = [];
  anulaciones: string[] = [];
  reembolsos: { id: string; datos: DatosReembolso }[] = [];
  creados: Partial<Pago>[] = [];
  private seq = 0;

  private reg(op: string, args: unknown[] = []) {
    this.llamadas.push({ op, args });
  }

  listarPagos() {
    return Promise.resolve({ rows: this.pagos, total: this.pagos.length, limite: 20, cursor: 0 });
  }
  buscarPago(id: string) {
    return Promise.resolve(this.pagos.find((p) => p.id === id) ?? null);
  }
  buscarReserva(id: string) {
    return Promise.resolve(this.reservas.find((r) => r.id === id) ?? null);
  }
  reservasPorIds(ids: string[]) {
    const s = new Set(ids);
    return Promise.resolve(this.reservas.filter((r) => s.has(r.id)));
  }
  buscarMetodo(clave: string, soloActivos = false) {
    return Promise.resolve(this.metodos.find((m) => m.clave === clave && (!soloActivos || m.activo)) ?? null);
  }
  buscarUsuario(id: string) {
    return Promise.resolve(this.usuarios.find((u) => u.id === id) ?? null);
  }
  tasaVigente() {
    return Promise.resolve(this.tasa);
  }
  buscarPagoDuplicado(metodoClave: string, refNorm: string, excluirReservaId: string) {
    return Promise.resolve(
      this.pagos.find((p) => p.referencia_norm === refNorm && p.reserva_id !== excluirReservaId && p.estado !== 'anulado') ?? null,
    );
  }
  crearPago(datos: Partial<Pago>) {
    const p = { id: `pago-${++this.seq}`, ...datos } as Pago;
    this.pagos.push(p);
    this.creados.push(datos);
    return Promise.resolve(p);
  }
  clavesMetodo() {
    return Promise.resolve(new Map<string, string>());
  }
  pagoFe(p: Pago) {
    this.reg('pagoFe', [p.id]);
    return Promise.resolve({ id: p.id });
  }
  reservaFe(r: Reserva) {
    this.reg('reservaFe', [r.id]);
    return Promise.resolve({ id: r.id, saldo_usd: '0.00' });
  }
  precargarReservas(reservas: Reserva[]) {
    this.reg('precargarReservas', [reservas.length]);
    return Promise.resolve({
      fechas: new Map(),
      tours: new Map(),
      pasajeros: new Map(),
      firmas: new Map(),
      vouchers: new Map(),
      ajustes: new Map(),
      lineas: new Map(),
      promos: new Map(),
    });
  }
  generarRecibo(pagoId: string) {
    this.recibosGenerados.push(pagoId);
    return Promise.resolve();
  }
  urlRecibo(pagoId: string) {
    this.reg('urlRecibo', [pagoId]);
    return Promise.resolve({ url: `https://recibo/${pagoId}`, expira_en: new Date('2027-01-01') });
  }
  anularPago(id: string, motivo: string, usuarioId: string) {
    this.reg('anularPago', [id, motivo, usuarioId]);
    this.anulaciones.push(id);
    return Promise.resolve();
  }
  recalcularEstadoPago(reservaId: string) {
    this.reg('recalcularEstadoPago', [reservaId]);
    const r = this.reservas.find((x) => x.id === reservaId);
    if (r) {
      const suma = this.pagos
        .filter((p) => p.reserva_id === reservaId && p.estado === 'aprobado')
        .reduce((acc, p) => acc + Number(p.monto_usd_equivalente ?? 0), 0);
      r.aprobado_usd = suma.toFixed(2);
    }
    return Promise.resolve();
  }
  registrarReembolso(id: string, datos: DatosReembolso) {
    this.reembolsos.push({ id, datos });
    return Promise.resolve();
  }
  confirmarPagoTransicion(reservaId: string) {
    this.confirmaciones.push(reservaId);
    return Promise.resolve();
  }
  procesarVoucher(reservaId: string) {
    this.vouchers.push(reservaId);
    return Promise.resolve();
  }
}
