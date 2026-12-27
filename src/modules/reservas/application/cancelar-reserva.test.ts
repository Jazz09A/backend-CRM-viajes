import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../../common/errors';
import { CancelarReservaUC } from './cancelar-reserva';
import { SmFake } from './testing/fakes';

const armar = () => {
  const sm = new SmFake();
  const uc = new CancelarReservaUC(sm);
  return { sm, uc };
};

describe('CancelarReservaUC', () => {
  it('despacha el evento cancelar con actor, motivo y origen', async () => {
    const { sm, uc } = armar();

    const res = await uc.ejecutar(
      'r-9',
      { origen: 'agencia', motivo: 'duplicada' },
      'u-1',
    );

    assert.equal(res.estado, 'cancelada');
    assert.equal(sm.transiciones.length, 1);
    assert.equal(sm.transiciones[0].id, 'r-9');
    assert.equal(sm.transiciones[0].evento, 'cancelar');
    assert.deepEqual(sm.transiciones[0].actor, { tipo: 'usuario', id: 'u-1' });
    assert.deepEqual(sm.transiciones[0].ctx, {
      motivo: 'duplicada',
      datos: { origen: 'agencia' },
    });
  });

  it('propaga la transición inválida de la state machine', async () => {
    const { sm, uc } = armar();
    sm.errorEnTransicion = DomainError.transicionInvalida(
      'No se puede cancelar una reserva en estado completada',
    );

    await assert.rejects(
      uc.ejecutar('r-1', { origen: 'cliente', motivo: 'x' }, 'u-1'),
      (e) => e instanceof DomainError && e.codigo === 'TRANSICION_INVALIDA',
    );
    assert.equal(sm.transiciones.length, 0);
  });
});
