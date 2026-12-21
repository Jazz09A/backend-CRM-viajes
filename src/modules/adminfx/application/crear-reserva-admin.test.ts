import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DomainError } from '../../../common/errors';
import { CrearReservaAdminUC } from './crear-reserva-admin';
import { ReservaAdminOpsFake } from './testing/fakes';

const bodyBase = {
  fecha_tour_id: 'ft-1',
  pago: { metodo_clave: 'card', monto: '100' },
};

describe('CrearReservaAdminUC', () => {
  it('happy path: crea base + pago + reservaFe, sin lineas/ajustes no guarda precio', async () => {
    const ops = new ReservaAdminOpsFake();
    const uc = new CrearReservaAdminUC(ops);
    const r = await uc.ejecutar(bodyBase, 'usr-1');

    const opsLlamadas = ops.llamadas.map((l) => l.op);
    assert.deepEqual(opsLlamadas, ['crearReservaBase', 'registrarPagoReserva', 'buscarReserva', 'reservaFe']);
    assert.equal(r.enlace, '/r/tok-1');
    assert.equal(r.expira_en, '2027-01-01T00:00:00Z');
    assert.equal(r.whatsapp_url, 'https://wa.me/123');
    assert.equal('precio' in r, false);
  });

  it('sin pago → 422 pago obligatorio, no crea nada', async () => {
    const ops = new ReservaAdminOpsFake();
    const uc = new CrearReservaAdminUC(ops);
    await assert.rejects(
      () => uc.ejecutar({ fecha_tour_id: 'ft-1' }, 'usr-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
    assert.equal(ops.llamadas.length, 0);
  });

  it('metodo inactivo → 422, no crea', async () => {
    const ops = new ReservaAdminOpsFake();
    const uc = new CrearReservaAdminUC(ops);
    await assert.rejects(
      () => uc.ejecutar({ ...bodyBase, pago: { metodo_clave: 'zzz', monto: '10' } }, 'usr-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
    assert.equal(ops.llamadas.length, 0);
  });

  it('lineas/ajustes: valida antes de crear y despues llama guardarPrecio', async () => {
    const ops = new ReservaAdminOpsFake();
    const uc = new CrearReservaAdminUC(ops);
    const r = await uc.ejecutar(
      {
        ...bodyBase,
        lineas: [{ concepto: 'Toldo', cantidad: 1, precio_unit_usd: '10.00' }],
        ajustes: [{ tipo: 'descuento', monto_usd: '5.00', motivo: 'promo' }],
        justificacion: 'ajuste de apertura',
      },
      'usr-1',
    );
    const opsLlamadas = ops.llamadas.map((l) => l.op);
    assert.deepEqual(opsLlamadas, ['crearReservaBase', 'guardarPrecio', 'registrarPagoReserva', 'buscarReserva', 'reservaFe']);
    assert.deepEqual(r.precio, { total_usd: '100.00' });
    const precioCall = ops.llamadas.find((l) => l.op === 'guardarPrecio')!;
    assert.equal((precioCall.args[1] as { motivo: string }).motivo, 'Alta de reserva con cargos iniciales');
  });

  it('linea invalida → 422 antes de crear (no queda reserva a medias)', async () => {
    const ops = new ReservaAdminOpsFake();
    const uc = new CrearReservaAdminUC(ops);
    await assert.rejects(
      () => uc.ejecutar({ ...bodyBase, lineas: [{ concepto: ' ', cantidad: 1, precio_unit_usd: '5' }] }, 'usr-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
    assert.equal(ops.llamadas.length, 0);
  });
});
