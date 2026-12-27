import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Pago, Reserva } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { PagosAdminUC } from './pagos-admin';
import { PagosAdminOpsFake } from './testing/fakes';

const reservaDe = (p: Partial<Reserva>): Reserva =>
  ({ id: 'res-1', estado: 'pendiente_pago', total_usd: '100.00', aprobado_usd: '0.00', reembolsado_usd: '0.00', ...p }) as Reserva;

const pagoDe = (p: Partial<Pago>): Pago =>
  ({ id: 'p-1', reserva_id: 'res-1', estado: 'aprobado', ...p }) as Pago;

describe('PagosAdminUC', () => {
  it('listar: compone pagoFe + reserva embebida', async () => {
    const ops = new PagosAdminOpsFake();
    ops.pagos.push(pagoDe({}));
    ops.reservas.push(reservaDe({}));
    const uc = new PagosAdminUC(ops);
    const r = await uc.listar({});
    assert.equal(r.items.length, 1);
    assert.equal(r.next_cursor, null);
    assert.equal(r.total, 1);
    assert.deepEqual(ops.llamadas.map((l) => l.op), ['precargarReservas', 'pagoFe', 'reservaFe']);
    const item = r.items[0] as { reserva: { id: string } };
    assert.equal(item.reserva.id, 'res-1');
  });

  it('detalle: 404 si el pago no existe; reserva embebida si existe', async () => {
    const ops = new PagosAdminOpsFake();
    const uc = new PagosAdminUC(ops);
    await assert.rejects(() => uc.detalle('x'), (e: unknown) => (e as DomainError).status === 404);
    ops.pagos.push(pagoDe({}));
    ops.reservas.push(reservaDe({}));
    const r = await uc.detalle('p-1');
    assert.equal((r.reserva as { id: string }).id, 'res-1');
  });

  it('detalle: 404 si falta la reserva del pago', async () => {
    const ops = new PagosAdminOpsFake();
    ops.pagos.push(pagoDe({}));
    const uc = new PagosAdminUC(ops);
    await assert.rejects(() => uc.detalle('p-1'), (e: unknown) => (e as DomainError).status === 404);
  });

  it('recibo: delega a urlRecibo', async () => {
    const ops = new PagosAdminOpsFake();
    ops.pagos.push(pagoDe({}));
    const uc = new PagosAdminUC(ops);
    const r = (await uc.recibo('p-1')) as { url: string };
    assert.equal(r.url, 'https://recibo/p-1');
  });

  it('validar: rechaza acciones distintas de anular; anular delega', async () => {
    const ops = new PagosAdminOpsFake();
    ops.pagos.push(pagoDe({}));
    ops.reservas.push(reservaDe({}));
    const uc = new PagosAdminUC(ops);
    await assert.rejects(
      () => uc.validar('p-1', { accion: 'aprobar' }, 'u-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
    const r = (await uc.validar('p-1', { accion: 'anular', motivo: 'duplicado' }, 'u-1')) as { ok: boolean };
    assert.equal(r.ok, true);
    assert.deepEqual(ops.anulaciones, ['p-1']);
    assert.deepEqual(ops.llamadas.find((l) => l.op === 'anularPago')?.args, ['p-1', 'duplicado', 'u-1']);
  });

  it('registrarEfectivo: pago nace aprobado + recibo; confirma si cubre saldo', async () => {
    const ops = new PagosAdminOpsFake();
    ops.reservas.push(reservaDe({ aprobado_usd: '40.00' }));
    ops.pagos.push(pagoDe({ id: 'p-prev', monto_usd_equivalente: '40.00' }));
    const uc = new PagosAdminUC(ops);
    const r = await uc.registrarEfectivo('res-1', { monto: '60' }, 'u-1');
    assert.equal(r.ok, true);
    const creado = ops.creados[0];
    assert.equal(creado.estado, 'aprobado');
    assert.equal(creado.moneda, 'USD');
    assert.equal(creado.monto_reportado, '60.00');
    assert.deepEqual(ops.recibosGenerados, ['pago-1']);
    // saldo 60 cubierto → confirmar_pago + voucher
    assert.deepEqual(ops.confirmaciones, ['res-1']);
    assert.deepEqual(ops.vouchers, ['res-1']);
  });

  it('registrarEfectivo: no confirma si queda saldo pendiente', async () => {
    const ops = new PagosAdminOpsFake();
    ops.reservas.push(reservaDe({}));
    const uc = new PagosAdminUC(ops);
    await uc.registrarEfectivo('res-1', { monto: '30' }, 'u-1');
    assert.deepEqual(ops.confirmaciones, []);
    assert.deepEqual(ops.recibosGenerados, ['pago-1']);
  });

  it('registrarEfectivo: RESERVA_LIQUIDADA y MONTO_EXCEDE_SALDO', async () => {
    const ops = new PagosAdminOpsFake();
    ops.reservas.push(reservaDe({ aprobado_usd: '100.00' }));
    const uc = new PagosAdminUC(ops);
    await assert.rejects(
      () => uc.registrarEfectivo('res-1', { monto: '10' }, 'u-1'),
      (e: unknown) => (e as DomainError).codigo === 'RESERVA_LIQUIDADA',
    );
    ops.reservas[0] = reservaDe({ aprobado_usd: '90.00' });
    await assert.rejects(
      () => uc.registrarEfectivo('res-1', { monto: '20' }, 'u-1'),
      (e: unknown) => (e as DomainError).codigo === 'MONTO_EXCEDE_SALDO',
    );
  });

  it('registrarEfectivo: monto inválido y método no configurado', async () => {
    const ops = new PagosAdminOpsFake();
    ops.reservas.push(reservaDe({}));
    const uc = new PagosAdminUC(ops);
    await assert.rejects(() => uc.registrarEfectivo('res-1', { monto: 'abc' }, 'u-1'));
    ops.metodos = [];
    await assert.rejects(
      () => uc.registrarEfectivo('res-1', { monto: '10' }, 'u-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('registrarPagoReserva: convierte VES con tasa vigente', async () => {
    const ops = new PagosAdminOpsFake();
    ops.metodos.push({ id: 'met-b', clave: 'pago_movil', activo: true } as never);
    ops.reservas.push(reservaDe({}));
    const uc = new PagosAdminUC(ops);
    const r = await uc.registrarPagoReserva('res-1', {
      metodo_clave: 'pago_movil',
      monto: '2500',
      moneda: 'VES',
      referencia: 'abc-123',
    }, 'u-1');
    assert.equal(r.ok, true);
    const creado = ops.creados[0];
    assert.equal(creado.moneda, 'VES');
    assert.equal(creado.tasa, '50.0000');
    assert.equal(creado.monto_usd_equivalente, '50.00');
    assert.equal(creado.referencia_norm, 'ABC123');
    assert.equal((creado.campos_extra as { _registrado_por_nombre: string })._registrado_por_nombre, 'Operadora');
  });

  it('registrarPagoReserva: marca duplicado por referencia en otra reserva', async () => {
    const ops = new PagosAdminOpsFake();
    ops.metodos.push({ id: 'met-b', clave: 'pago_movil', activo: true } as never);
    ops.reservas.push(reservaDe({}));
    ops.pagos.push(pagoDe({ id: 'p-otro', reserva_id: 'res-2', referencia_norm: 'ABC123' }));
    const uc = new PagosAdminUC(ops);
    await uc.registrarPagoReserva('res-1', { metodo_clave: 'pago_movil', monto: '10', referencia: 'abc123' }, 'u-1');
    assert.equal(ops.creados[0].duplicado_de_pago_id, 'p-otro');
  });

  it('registrarPagoReserva: 422 sin método activo', async () => {
    const ops = new PagosAdminOpsFake();
    ops.reservas.push(reservaDe({}));
    const uc = new PagosAdminUC(ops);
    await assert.rejects(
      () => uc.registrarPagoReserva('res-1', { metodo_clave: 'inexistente', monto: '10' }, 'u-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('registrarPagoReserva: VES sin tasa vigente → 422', async () => {
    const ops = new PagosAdminOpsFake();
    ops.metodos.push({ id: 'met-b', clave: 'pago_movil', activo: true } as never);
    ops.reservas.push(reservaDe({}));
    ops.tasa = null;
    const uc = new PagosAdminUC(ops);
    await assert.rejects(
      () => uc.registrarPagoReserva('res-1', { metodo_clave: 'pago_movil', monto: '100', moneda: 'VES' }, 'u-1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('reembolsar: delega al servicio de pagos', async () => {
    const ops = new PagosAdminOpsFake();
    ops.pagos.push(pagoDe({}));
    const uc = new PagosAdminUC(ops);
    const r = await uc.reembolsar('p-1', { monto: '10', metodo: 'zelle', motivo: 'x' }, 'u-1');
    assert.equal(r.ok, true);
    assert.equal(ops.reembolsos[0].datos.monto_usd, 10);
    await assert.rejects(() => uc.reembolsar('x', { monto: '1', metodo: 'z', motivo: 'y' }, 'u-1'), (e: unknown) => (e as DomainError).status === 404);
  });
});
