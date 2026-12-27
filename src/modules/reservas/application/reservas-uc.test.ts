import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/configuration';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import { ReservasService } from '../reservas.service';
import type { ReservaStateMachine } from '../reserva-state-machine';
import type { Reserva, Tour, TourFormVersion } from '../../../database/entities';
import { CrearReservaUC } from './crear-reserva';
import { CancelarReservaUC } from './cancelar-reserva';
import { RegenerarEnlaceUC } from './regenerar-enlace';
import { ExtenderHoldUC } from './extender-hold';
import { AHORA, CuposFake, fechaPublicada, RepoFake, SmFake } from './testing/fakes';

/**
 * Primer caso de uso sin BD: el service se ejerce únicamente a través de los
 * puertos fakeados a mano. No se importa typeorm ni se monta DataSource.
 */
const armar = (flags: Record<string, boolean> = {}) => {
  const repo = new RepoFake();
  const cupos = new CuposFake();
  const sm = new SmFake();
  const reloj = new RelojFijo(AHORA);
  const crearUC = new CrearReservaUC(repo, cupos, sm, reloj);
  const cancelarUC = new CancelarReservaUC(sm);
  const regenerarEnlaceUC = new RegenerarEnlaceUC(repo, sm, reloj);
  const extenderHoldUC = new ExtenderHoldUC(repo, reloj);
  const config = { get: () => flags } as unknown as ConfigService<AppConfig, true>;
  const service = new ReservasService(
    repo,
    cupos,
    sm as unknown as ReservaStateMachine,
    reloj,
    crearUC,
    cancelarUC,
    regenerarEnlaceUC,
    extenderHoldUC,
    config,
  );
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

  it('crear despacha al caso de uso cuando el flag CA_UC_RESERVAS_CREAR está activo', async () => {
    const { repo, sm, service } = armar({ UC_RESERVAS_CREAR: true });
    repo.fechas.set('ft-1', fechaPublicada());

    const res = await service.crear({ fecha_tour_id: 'ft-1' }, 'u-1');

    assert.equal(res.reserva.estado, 'enlace_creado');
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
