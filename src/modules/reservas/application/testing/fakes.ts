import type {
  EnlaceReserva,
  FechaTour,
  Pasajero,
  Reserva,
  Tour,
  TourFormVersion,
} from '../../../../database/entities';
import type { CupoGateway, FiltroListadoReservas, ReservaRepository } from '../ports';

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
    return Promise.resolve(this.pasajeros);
  }
  listarEnlaces(_reservaId: string) {
    return Promise.resolve(this.enlaces);
  }
  revocarEnlacesVigentes(reservaId: string, en: Date, por: string) {
    this.revocados.push({ reservaId, en, por });
    return Promise.resolve();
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

export class SmFake {
  enlacesCreados: string[] = [];
  transiciones: { id: string; evento: string; actor: unknown; ctx: unknown }[] = [];
  errorEnTransicion?: Error;
  crearEnlace(reservaId: string) {
    this.enlacesCreados.push(reservaId);
    return Promise.resolve({
      token: 'tok-abc',
      enlace: { expira_en: new Date('2027-01-01T00:00:00Z') } as EnlaceReserva,
    });
  }
  transicionar(id: string, evento: string, actor: unknown, ctx?: unknown) {
    if (this.errorEnTransicion) return Promise.reject(this.errorEnTransicion);
    this.transiciones.push({ id, evento, actor, ctx });
    return Promise.resolve({ id, estado: 'cancelada' } as Reserva);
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
