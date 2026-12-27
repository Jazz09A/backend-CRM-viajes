import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EnlaceReserva, Pasajero, Reserva } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import { IniciarRegistroUC } from './iniciar-registro';
import { RepoFake, SmFake } from '../../reservas/application/testing/fakes';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';

const AHORA = new Date('2026-12-15T10:00:00Z');

const reservaDe = (parcial: Partial<Reserva> = {}): Reserva =>
  ({ id: 'res-1', estado: 'enlace_creado', version: 1, ...parcial }) as Reserva;

const enlaceDe = (parcial: Partial<EnlaceReserva> = {}): EnlaceReserva =>
  ({ id: 'enl-1', reserva_id: 'res-1', estado: 'vigente', ...parcial }) as EnlaceReserva;

const armar = (reserva: Reserva, enlace: EnlaceReserva) => {
  const repo = new RepoFake();
  const sm = new SmFake();
  sm.resolucion = { reserva, enlace };
  const uc = new IniciarRegistroUC(repo, sm as unknown as ReservaStateMachine, new RelojFijo(AHORA));
  return { repo, sm, uc };
};

describe('IniciarRegistroUC', () => {
  it('marca aviso, consume el enlace, transiciona y crea titular placeholder', async () => {
    const reserva = reservaDe();
    const enlace = enlaceDe();
    const { repo, sm, uc } = armar(reserva, enlace);

    const res = await uc.ejecutar('tok', { acepta_aviso_privacidad: true });

    assert.deepEqual(res, { reserva_id: 'res-1', ya_iniciada: false });
    assert.equal(reserva.aviso_privacidad_version, 'v1');
    assert.equal(reserva.aviso_privacidad_en?.getTime(), AHORA.getTime());
    assert.equal(enlace.estado, 'usado');
    assert.equal(enlace.usado_en?.getTime(), AHORA.getTime());
    assert.equal(sm.transiciones.length, 1);
    assert.equal(sm.transiciones[0].evento, 'iniciar_registro');
    const titular = await repo.buscarTitular('res-1');
    assert.ok(titular);
    assert.equal(titular!.es_titular, true);
    assert.equal(titular!.orden, 0);
  });

  it('idempotente: reserva ya iniciada devuelve ya_iniciada sin tocar nada', async () => {
    const reserva = reservaDe({ estado: 'en_registro' });
    const enlace = enlaceDe({ estado: 'usado' });
    const { repo, sm, uc } = armar(reserva, enlace);

    const res = await uc.ejecutar('tok', { acepta_aviso_privacidad: true });

    assert.deepEqual(res, { reserva_id: 'res-1', ya_iniciada: true });
    assert.equal(sm.transiciones.length, 0);
    assert.equal(repo.pasajeros.length, 0);
    assert.equal(enlace.estado, 'usado');
  });

  it('sin aceptar el aviso lanza VALIDACION y no transiciona', async () => {
    const { sm, uc } = armar(reservaDe(), enlaceDe());

    await assert.rejects(
      uc.ejecutar('tok', {}),
      (e) => e instanceof DomainError && e.codigo === 'VALIDACION',
    );
    assert.equal(sm.transiciones.length, 0);
  });

  it('no duplica el titular si ya existe', async () => {
    const reserva = reservaDe();
    const { repo, uc } = armar(reserva, enlaceDe());
    repo.pasajeros.push({ reserva_id: 'res-1', es_titular: true } as Pasajero);

    await uc.ejecutar('tok', { acepta_aviso_privacidad: true });

    assert.equal(repo.pasajeros.filter((p) => p.es_titular).length, 1);
  });

  it('un enlace ya usado conserva su estado', async () => {
    const enlace = enlaceDe({ estado: 'usado' });
    const { uc } = armar(reservaDe(), enlace);

    await uc.ejecutar('tok', { acepta_aviso_privacidad: true });

    assert.equal(enlace.estado, 'usado');
    assert.equal(enlace.usado_en?.getTime(), AHORA.getTime());
  });
});
