import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import { ReservasService } from '../reservas.service';
import type { ReservaStateMachine } from '../reserva-state-machine';
import type {
  CupoGateway,
  FiltroListadoReservas,
  ReservaRepository,
} from './ports';
import type {
  EnlaceReserva,
  FechaTour,
  Pasajero,
  Reserva,
  Tour,
  TourFormVersion,
} from '../../../database/entities';

/**
 * Primer caso de uso sin BD: el service se ejerce únicamente a través de los
 * puertos fakeados a mano. No se importa typeorm ni se monta DataSource.
 */
class RepoFake implements ReservaRepository {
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

class CuposFake implements CupoGateway {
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

class SmFake {
  enlacesCreados: string[] = [];
  transiciones: { id: string; evento: string; actor: unknown }[] = [];
  crearEnlace(reservaId: string) {
    this.enlacesCreados.push(reservaId);
    return Promise.resolve({
      token: 'tok-abc',
      enlace: { expira_en: new Date('2027-01-01T00:00:00Z') } as EnlaceReserva,
    });
  }
  transicionar(id: string, evento: string, actor: unknown) {
    this.transiciones.push({ id, evento, actor });
    return Promise.resolve({ id, estado: 'cancelada' } as Reserva);
  }
}

const AHORA = new Date('2026-12-15T10:00:00');

const fechaPublicada = (parcial: Partial<FechaTour> = {}): FechaTour =>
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

const armar = () => {
  const repo = new RepoFake();
  const cupos = new CuposFake();
  const sm = new SmFake();
  const reloj = new RelojFijo(AHORA);
  const service = new ReservasService(repo, cupos, sm as unknown as ReservaStateMachine, reloj);
  repo.tours.set('t-1', { id: 't-1', nombre: 'Tour' } as Tour);
  return { repo, cupos, sm, reloj, service };
};

describe('UC reservas sin BD (puertos fakeados)', () => {
  it('crear con fecha publicada y cupo devuelve reserva + enlace', async () => {
    const { repo, sm, service } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    repo.formVersions.push({ id: 'fv-2', tour_id: 't-1', version: 2, estado: 'publicada' } as TourFormVersion);

    const res = await service.crear({ fecha_tour_id: 'ft-1' }, 'u-1');

    assert.equal(res.reserva.estado, 'enlace_creado');
    assert.equal(res.reserva.form_version_id, 'fv-2');
    assert.equal(res.enlace.token, 'tok-abc');
    assert.equal(res.enlace.url, '/r/tok-abc');
    assert.deepEqual(sm.enlacesCreados, [res.reserva.id]);
  });

  it('crear falla con SIN_CUPO cuando la fecha está agotada', async () => {
    const { repo, cupos, service } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    cupos.disponible = 0;

    await assert.rejects(
      service.crear({ fecha_tour_id: 'ft-1' }, 'u-1'),
      (e) =>
        e instanceof DomainError &&
        e.codigo === 'VALIDACION' &&
        e.detalles?.[0]?.codigo === 'SIN_CUPO',
    );
  });

  it('crear falla si la fecha no está publicada', async () => {
    const { repo, service } = armar();
    repo.fechas.set('ft-1', fechaPublicada({ estado: 'borrador' }));

    await assert.rejects(
      service.crear({ fecha_tour_id: 'ft-1' }, 'u-1'),
      (e) =>
        e instanceof DomainError && e.detalles?.[0]?.codigo === 'FECHA_NO_PUBLICADA',
    );
  });

  it('crear falla pasado el corte de venta (RelojFijo)', async () => {
    const { repo, reloj, service } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    // Salida 2026-12-20 06:00 - 12h → corte 2026-12-19 18:00; saltar a después.
    reloj.fijar(new Date('2026-12-19T19:00:00'));

    await assert.rejects(
      service.crear({ fecha_tour_id: 'ft-1' }, 'u-1'),
      (e) =>
        e instanceof DomainError && e.detalles?.[0]?.codigo === 'FECHA_CERRADA',
    );
  });

  it('cancelar despacha el evento a la state machine con el actor', async () => {
    const { sm, service } = armar();

    const res = await service.cancelar(
      'r-9',
      { origen: 'agencia', motivo: 'duplicada' },
      'u-1',
    );

    assert.equal(res.estado, 'cancelada');
    assert.equal(sm.transiciones.length, 1);
    assert.equal(sm.transiciones[0].evento, 'cancelar');
    assert.deepEqual(sm.transiciones[0].actor, { tipo: 'usuario', id: 'u-1' });
  });

  it('extenderHold exige hold activo y alarga expira_en como máximo 72h', async () => {
    const { repo, reloj, service } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    const sinHold = { id: 'r-1', cupo_estado: 'ninguno', version: 1 } as Reserva;
    repo.reservas.set('r-1', sinHold);

    await assert.rejects(
      service.extenderHold('r-1', 10, 'm', 'u-1'),
      (e) => e instanceof DomainError && e.codigo === 'TRANSICION_INVALIDA',
    );

    const conHold = {
      id: 'r-2',
      cupo_estado: 'retenido',
      expira_en: new Date('2026-12-16T00:00:00'),
      version: 3,
      fecha_tour_id: 'ft-1',
    } as Reserva;
    repo.reservas.set('r-2', conHold);

    const detalle = await service.extenderHold('r-2', 100, 'm', 'u-1');

    const esperada = new Date(reloj.ahora().getTime() + 72 * 3600 * 1000);
    assert.equal(conHold.version, 4);
    assert.equal(conHold.expira_en?.getTime(), esperada.getTime());
    assert.equal(detalle.id, 'r-2');
  });
});
