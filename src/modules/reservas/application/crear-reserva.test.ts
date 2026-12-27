import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import type { Tour, TourFormVersion } from '../../../database/entities';
import { CrearReservaUC } from './crear-reserva';
import { AHORA, CuposFake, fechaPublicada, RepoFake, SmFake } from './testing/fakes';

const armar = () => {
  const repo = new RepoFake();
  const cupos = new CuposFake();
  const sm = new SmFake();
  const reloj = new RelojFijo(AHORA);
  const uc = new CrearReservaUC(repo, cupos, sm, reloj);
  repo.tours.set('t-1', { id: 't-1', nombre: 'Tour' } as Tour);
  return { repo, cupos, sm, reloj, uc };
};

describe('CrearReservaUC', () => {
  it('crea la reserva en enlace_creado con la versión publicada del formulario', async () => {
    const { repo, sm, uc } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    repo.formVersions.push(
      { id: 'fv-1', tour_id: 't-1', version: 1, estado: 'publicada' } as TourFormVersion,
      { id: 'fv-3', tour_id: 't-1', version: 3, estado: 'publicada' } as TourFormVersion,
      { id: 'fv-4', tour_id: 't-1', version: 4, estado: 'borrador' } as TourFormVersion,
    );

    const res = await uc.ejecutar({ fecha_tour_id: 'ft-1' }, 'u-1');

    assert.equal(res.reserva.estado, 'enlace_creado');
    assert.equal(res.reserva.estado_pago, 'sin_pago');
    assert.equal(res.reserva.form_version_id, 'fv-3');
    assert.equal(res.reserva.creada_por, 'u-1');
    assert.match(res.reserva.ref_corta, /^[A-Z2-9]{8}$/);
    assert.equal(res.enlace.token, 'tok-abc');
    assert.equal(res.enlace.url, '/r/tok-abc');
    assert.equal(res.enlace.expira_en, '2027-01-01T00:00:00.000Z');
    assert.equal(res.whatsapp_url, null);
    assert.deepEqual(res.advertencias, []);
    assert.deepEqual(sm.enlacesCreados, [res.reserva.id]);
  });

  it('advierte «Quedan pocos cupos» cuando la disponibilidad es 3 o menos', async () => {
    const { repo, cupos, uc } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    cupos.disponible = 3;

    const res = await uc.ejecutar({ fecha_tour_id: 'ft-1' }, 'u-1');

    assert.deepEqual(res.advertencias, ['Quedan pocos cupos']);
  });

  it('rechaza una fecha inexistente', async () => {
    const { uc } = armar();

    await assert.rejects(
      uc.ejecutar({ fecha_tour_id: 'no-existe' }, 'u-1'),
      (e) => e instanceof DomainError && e.codigo === 'NO_ENCONTRADO',
    );
  });

  it('rechaza una fecha no publicada', async () => {
    const { repo, uc } = armar();
    repo.fechas.set('ft-1', fechaPublicada({ estado: 'borrador' }));

    await assert.rejects(
      uc.ejecutar({ fecha_tour_id: 'ft-1' }, 'u-1'),
      (e) => e instanceof DomainError && e.detalles?.[0]?.codigo === 'FECHA_NO_PUBLICADA',
    );
  });

  it('rechaza la venta pasado el corte configurado en la fecha', async () => {
    const { repo, reloj, uc } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    reloj.fijar(new Date('2026-12-19T18:00:01'));

    await assert.rejects(
      uc.ejecutar({ fecha_tour_id: 'ft-1' }, 'u-1'),
      (e) => e instanceof DomainError && e.detalles?.[0]?.codigo === 'FECHA_CERRADA',
    );
  });

  it('rechaza con SIN_CUPO cuando la fecha está agotada', async () => {
    const { repo, cupos, uc } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    cupos.disponible = 0;

    await assert.rejects(
      uc.ejecutar({ fecha_tour_id: 'ft-1' }, 'u-1'),
      (e) => e instanceof DomainError && e.detalles?.[0]?.codigo === 'SIN_CUPO',
    );
  });
});
