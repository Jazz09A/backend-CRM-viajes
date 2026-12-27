import type {
  EnlaceReserva,
  FechaTour,
  Firma,
  Pasajero,
  PlantillaTerminosVersion,
  Reserva,
  ReservaEstadoHistorial,
  TasaCambio,
  Tarifa,
  Tour,
  TourFormVersion,
  Voucher,
} from '../../../../database/entities';
import type {
  ConfiguracionGateway,
  CupoGateway,
  FiltroListadoReservas,
  HandleTx,
  OutboxPort,
  ReservaRepository,
  ReservaTxRepo,
  UnidadTrabajo,
} from '../ports';

export class RepoFake implements ReservaRepository {
  reservas = new Map<string, Reserva>();
  fechas = new Map<string, FechaTour>();
  tours = new Map<string, Tour>();
  formVersions: TourFormVersion[] = [];
  pasajeros: Pasajero[] = [];
  enlaces: EnlaceReserva[] = [];
  revocados: { reservaId: string; en: Date; por: string }[] = [];

  buscarReserva(id: string) {
    return Promise.resolve(this.reservas.get(id) ?? null);
  }
  crearReserva(datos: Partial<Reserva>) {
    const r = { id: `r-${this.reservas.size + 1}`, version: 1, ...datos } as Reserva;
    this.reservas.set(r.id, r);
    return Promise.resolve(r);
  }
  guardarReserva(reserva: Reserva) {
    this.reservas.set(reserva.id, reserva);
    return Promise.resolve(reserva);
  }
  listarReservasAdmin(_filtro: FiltroListadoReservas) {
    return Promise.resolve([...this.reservas.values()]);
  }
  listarPasajeros(_reservaId: string) {
    return Promise.resolve([...this.pasajeros]);
  }
  buscarTitular(reservaId: string) {
    return Promise.resolve(
      this.pasajeros.find((p) => p.reserva_id === reservaId && p.es_titular) ?? null,
    );
  }
  crearPasajero(datos: Partial<Pasajero>) {
    const p = { id: `p-${this.pasajeros.length + 1}`, ...datos } as Pasajero;
    this.pasajeros.push(p);
    return Promise.resolve(p);
  }
  guardarPasajero(pasajero: Pasajero) {
    return Promise.resolve(pasajero);
  }
  guardarPasajeros(_pasajeros: Pasajero[]) {
    return Promise.resolve();
  }
  listarTitularesPorDocumentoIdx(documentoIdx: string) {
    return Promise.resolve(
      this.pasajeros.filter((p) => p.documento_idx === documentoIdx && p.es_titular),
    );
  }
  tarifas: Tarifa[] = [];
  listarTarifas(fechaTourId: string) {
    return Promise.resolve(this.tarifas.filter((t) => t.fecha_tour_id === fechaTourId));
  }
  buscarReservaPorCorreoVerificado(reservaIds: string[], correo: string) {
    const ids = new Set(reservaIds);
    return Promise.resolve(
      [...this.reservas.values()].find((r) => ids.has(r.id) && r.correo_verificado === correo) ?? null,
    );
  }
  firmas: Firma[] = [];
  buscarFirmaVigente(reservaId: string) {
    return Promise.resolve(
      [...this.firmas]
        .filter((f) => f.reserva_id === reservaId && f.vigente)
        .sort((a, b) => (b.creado_en?.getTime() ?? 0) - (a.creado_en?.getTime() ?? 0))[0] ?? null,
    );
  }
  crearFirma(datos: Partial<Firma>) {
    const f = { id: `f-${this.firmas.length + 1}`, ...datos } as Firma;
    this.firmas.push(f);
    return Promise.resolve(f);
  }
  terminosVersions: PlantillaTerminosVersion[] = [];
  buscarTerminosVersion(id: string) {
    return Promise.resolve(this.terminosVersions.find((v) => v.id === id) ?? null);
  }
  listarEnlaces(_reservaId: string) {
    return Promise.resolve(this.enlaces);
  }
  revocarEnlacesVigentes(reservaId: string, en: Date, por: string) {
    this.revocados.push({ reservaId, en, por });
    return Promise.resolve();
  }
  crearEnlace(datos: Partial<EnlaceReserva>) {
    const e = { id: `e-${this.enlaces.length + 1}`, ...datos } as EnlaceReserva;
    this.enlaces.push(e);
    return Promise.resolve(e);
  }
  buscarEnlacePorHash(hash: string) {
    return Promise.resolve(this.enlaces.find((e) => e.token_hash === hash) ?? null);
  }
  guardarEnlace(enlace: EnlaceReserva) {
    return Promise.resolve(enlace);
  }
  buscarFechaTour(id: string) {
    return Promise.resolve(this.fechas.get(id) ?? null);
  }
  buscarTour(id: string) {
    return Promise.resolve(this.tours.get(id) ?? null);
  }
  buscarFormVersionPublicada(tourId: string) {
    const pub = this.formVersions
      .filter((v) => v.tour_id === tourId && v.estado === 'publicada')
      .sort((a, b) => b.version - a.version);
    return Promise.resolve(pub[0] ?? null);
  }
}

export class CuposFake implements CupoGateway {
  disponible = 5;
  retenciones: { fechaId: string; n: number }[] = [];
  disponibilidad() {
    return Promise.resolve({
      cupos_total: 10,
      sobrecupo_autorizado: 0,
      retenidos: 10 - this.disponible,
      vendidos: 0,
      disponible: this.disponible,
    });
  }
  retener(fechaId: string, _reservaId: string, n: number) {
    this.retenciones.push({ fechaId, n });
    return Promise.resolve(true);
  }
  liberar() {
    return Promise.resolve();
  }
  vender() {
    return Promise.resolve();
  }
}

export class ConfigFake implements ConfiguracionGateway {
  valores: Record<string, unknown> = {};
  tasa: TasaCambio | null = null;
  obtener(clave: string) {
    return Promise.resolve(this.valores[clave] ?? null);
  }
  obtenerOpcional(clave: string) {
    return Promise.resolve(clave in this.valores ? this.valores[clave] : undefined);
  }
  listar() {
    return Promise.resolve({ ...this.valores });
  }
  tasaVigente() {
    return Promise.resolve(this.tasa);
  }
}

export class OutboxFake implements OutboxPort {
  eventos: { tipo: string; payload: Record<string, unknown> }[] = [];
  publicar(_tx: HandleTx, tipo: string, payload: Record<string, unknown>) {
    this.eventos.push({ tipo, payload });
    return Promise.resolve();
  }
  encolar(tipo: string, payload: Record<string, unknown>) {
    this.eventos.push({ tipo, payload });
    return Promise.resolve();
  }
  pendientes() {
    return Promise.resolve([]);
  }
  marcarProcesado() {
    return Promise.resolve();
  }
  marcarReintento() {
    return Promise.resolve();
  }
}

export class SmFake {
  enlacesCreados: string[] = [];
  transiciones: { id: string; evento: string; actor: unknown; ctx: unknown }[] = [];
  errorEnTransicion?: Error;
  resolucion?: { reserva: Reserva; enlace: EnlaceReserva };
  crearEnlace(reservaId: string) {
    this.enlacesCreados.push(reservaId);
    return Promise.resolve({
      token: 'tok-abc',
      enlace: { expira_en: new Date('2027-01-01T00:00:00Z') } as EnlaceReserva,
    });
  }
  resolverPorToken(_token: string) {
    if (!this.resolucion) return Promise.reject(new Error('resolucion no configurada'));
    return Promise.resolve(this.resolucion);
  }
  ventana = new Date('2027-01-01T00:00:00Z');
  ventanaInactividad() {
    return Promise.resolve(this.ventana);
  }
  transicionar(id: string, evento: string, actor: unknown, ctx?: unknown) {
    if (this.errorEnTransicion) return Promise.reject(this.errorEnTransicion);
    this.transiciones.push({ id, evento, actor, ctx });
    return Promise.resolve({ id, estado: 'cancelada' } as Reserva);
  }
}

/** Repo con alcance de tx: comparte el estado de un RepoFake existente. */
export class TxRepoFake implements ReservaTxRepo {
  constructor(private readonly repo: RepoFake) {}

  firmasInvalidadas: { reservaId: string; en: Date; motivo: string }[] = [];
  enlacesRevocados: { reservaId: string; en: Date }[] = [];
  vouchersInvalidados: string[] = [];
  vouchersCreados: Voucher[] = [];
  historial: Partial<ReservaEstadoHistorial>[] = [];
  contador = 0;

  buscarBloqueada(id: string) {
    return this.repo.buscarReserva(id);
  }
  guardarReserva(reserva: Reserva) {
    return this.repo.guardarReserva(reserva);
  }
  registrarHistorial(datos: Partial<ReservaEstadoHistorial>) {
    this.historial.push(datos);
    return Promise.resolve();
  }
  invalidarFirmas(reservaId: string, en: Date, motivo: string) {
    this.firmasInvalidadas.push({ reservaId, en, motivo });
    return Promise.resolve();
  }
  revocarEnlaces(reservaId: string, en: Date) {
    this.enlacesRevocados.push({ reservaId, en });
    return Promise.resolve();
  }
  invalidarVouchers(reservaId: string) {
    this.vouchersInvalidados.push(reservaId);
    return Promise.resolve();
  }
  crearVoucher(datos: Partial<Voucher>) {
    const v = { id: `v-${this.vouchersCreados.length + 1}`, ...datos } as Voucher;
    this.vouchersCreados.push(v);
    return Promise.resolve(v);
  }
  siguienteCodigo() {
    this.contador += 1;
    return Promise.resolve(this.contador);
  }
}

export class UnidadTrabajoFake implements UnidadTrabajo {
  constructor(
    readonly repo: RepoFake,
    readonly tx: TxRepoFake = new TxRepoFake(repo),
  ) {}
  ejecutar<T>(fn: (tx: HandleTx, repo: ReservaTxRepo) => Promise<T>): Promise<T> {
    return fn({}, this.tx);
  }
}

export const AHORA = new Date('2026-12-15T10:00:00');

export const fechaPublicada = (parcial: Partial<FechaTour> = {}): FechaTour =>
  ({
    id: 'ft-1',
    tour_id: 't-1',
    fecha_salida: '2026-12-20',
    hora_salida: '06:00',
    estado: 'publicada',
    corte_venta_horas: 12,
    cupos_total: 10,
    ...parcial,
  }) as FechaTour;
