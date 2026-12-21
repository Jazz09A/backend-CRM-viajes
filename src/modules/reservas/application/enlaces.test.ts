import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import type { Reserva } from '../../../database/entities';
import { ExtenderHoldUC } from './extender-hold';
import { RegenerarEnlaceUC } from './regenerar-enlace';
import { AHORA, fechaPublicada, RepoFake, SmFake } from './testing/fakes';

const armar = () => {
  const repo = new RepoFake();
  const sm = new SmFake();
  const reloj = new RelojFijo(AHORA);
  return {
    repo,
    sm,
    reloj,
    regenerar: new RegenerarEnlaceUC(repo, sm, reloj),
    extender: new ExtenderHoldUC(repo, reloj),
  };
};

describe('RegenerarEnlaceUC', () => {
  it('revoca los enlaces vigentes y emite uno nuevo', async () => {
    const { repo, sm, reloj, regenerar } = armar();
    repo.reservas.set('r-1', { id: 'r-1', estado: 'enlace_creado' } as Reserva);

    const res = await regenerar.ejecutar('r-1', 'u-1');

    assert.deepEqual(repo.revocados, [{ reservaId: 'r-1', en: reloj.ahora(), por: 'u-1' }]);
    assert.deepEqual(sm.enlacesCreados, ['r-1']);
    assert.equal(res.enlace.token, 'tok-abc');
    assert.equal(res.enlace.url, '/r/tok-abc');
    assert.equal(res.whatsapp_url, null);
  });

  it('falla si la reserva no existe', async () => {
    const { regenerar } = armar();

    await assert.rejects(
      regenerar.ejecutar('inexistente', 'u-1'),
      (e) => e instanceof DomainError && e.codigo === 'NO_ENCONTRADO',
    );
  });
});

describe('ExtenderHoldUC', () => {
  it('alarga expira_en respetando el tope de 72h', async () => {
    const { repo, reloj, extender } = armar();
    repo.fechas.set('ft-1', fechaPublicada());
    const reserva = {
      id: 'r-2',
      cupo_estado: 'retenido',
      expira_en: new Date('2026-12-16T00:00:00'),
      version: 3,
      fecha_tour_id: 'ft-1',
    } as Reserva;
    repo.reservas.set('r-2', reserva);

    const detalle = await extender.ejecutar('r-2', 100, 'm', 'u-1');

    const esperada = new Date(reloj.ahora().getTime() + 72 * 3600 * 1000);
    assert.equal(reserva.version, 4);
    assert.equal(reserva.expira_en?.getTime(), esperada.getTime());
    assert.equal(detalle.id, 'r-2');
  });

  it('rechaza una reserva sin hold activo', async () => {
    const { repo, extender } = armar();
    repo.reservas.set('r-1', { id: 'r-1', cupo_estado: 'ninguno' } as Reserva);

    await assert.rejects(
      extender.ejecutar('r-1', 10, 'm', 'u-1'),
      (e) => e instanceof DomainError && e.codigo === 'TRANSICION_INVALIDA',
    );
  });

  it('falla si la reserva no existe', async () => {
    const { extender } = armar();

    await assert.rejects(
      extender.ejecutar('inexistente', 10, 'm', 'u-1'),
      (e) => e instanceof DomainError && e.codigo === 'NO_ENCONTRADO',
    );
  });
});
