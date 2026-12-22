import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import {
  AuditLog,
  Cliente,
  CodigoPromocional,
  CupoOpcion,
  EnlaceReserva,
  FechaTour,
  Firma,
  MetodoPago,
  NotificacionPanel,
  Pago,
  Pasajero,
  PlantillaMensaje,
  PlantillaTerminos,
  PlantillaTerminosVersion,
  PoliticaCancelacion,
  PuntoSalida,
  Reembolso,
  Reserva,
  ReservaAjuste,
  ReservaLinea,
  TasaCambio,
  Tarifa,
  Tour,
  TourFormVersion,
  TourPuntoAbordaje,
  Usuario,
  Voucher,
  TODAS_ENTIDADES,
} from '../../database/entities';
import type { ReservaStateMachine } from '../reservas/reserva-state-machine';
import { AdminFxService } from './adminfx.service';

/**
 * **Tope de los abonos** (`registrarPagoEfectivo` / `registrarPagoReserva`).
 *
 * Un abono no puede superar el saldo pendiente ni registrarse cuando la
 * reserva ya está liquidada. La regla se aplica sólo en el panel: el reporte
 * del cliente conserva su validación laxa (2×).
 */
describe('AdminFxService · tope de abonos', () => {
  let ds: DataSource;
  let service: AdminFxService;
  let reservaId = '';
  const usuarioId = uuidv7();
  const recibos: string[] = [];

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  const stateMachineStub = {} as ReservaStateMachine;
  const reservasStub = {} as never;
  // `recalcularEstadoPago` no toca los saldos: el test los fija a mano.
  const pagosStub = { recalcularEstadoPago: async () => null } as never;
  const configStub = { tasaVigente: async () => ({ tasa: '100.00' }) } as never;

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: TODAS_ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();

    service = new AdminFxService(
      repo(Reserva),
      repo(Cliente),
      repo(EnlaceReserva),
      repo(Pasajero),
      repo(FechaTour),
      repo(Tarifa),
      repo(CupoOpcion),
      repo(Tour),
      repo(PuntoSalida),
      repo(TourPuntoAbordaje),
      repo(TourFormVersion),
      repo(MetodoPago),
      repo(Pago),
      repo(Reembolso),
      repo(ReservaAjuste),
      repo(ReservaLinea),
      repo(Firma),
      repo(Voucher),
      repo(TasaCambio),
      repo(PlantillaTerminos),
      repo(PlantillaTerminosVersion),
      repo(PoliticaCancelacion),
      repo(PlantillaMensaje),
      repo(CodigoPromocional),
      repo(Usuario),
      repo(AuditLog),
      repo(NotificacionPanel),
      reservasStub,
      pagosStub,
      stateMachineStub,
      configStub,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        generarEnSegundoPlano: async (id: string) => {
          recibos.push(id);
        },
      } as never,
      { get: () => undefined } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    recibos.length = 0;
    for (const e of [
      Reserva,
      Pago,
      MetodoPago,
      Usuario,
      AuditLog,
      Cliente,
      Pasajero,
      FechaTour,
      Tour,
    ]) {
      await ds.getRepository(e).clear();
    }

    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({ nombre: 'Morrocoy', tipo: 'full_day', estado: 'activo' }),
    );
    const fecha = await ds.getRepository(FechaTour).save(
      ds.getRepository(FechaTour).create({
        tour_id: tour.id,
        fecha_salida: '2026-12-20',
        hora_salida: '06:00',
        cupos_total: 20,
        estado: 'publicada',
      }),
    );

    await ds.getRepository(MetodoPago).save(
      ds.getRepository(MetodoPago).create({
        clave: 'efectivo',
        nombre: 'Efectivo',
        moneda: 'USD',
        activo: true,
        orden: 0,
      }),
    );
    await ds.getRepository(MetodoPago).save(
      ds.getRepository(MetodoPago).create({
        clave: 'transferencia',
        nombre: 'Transferencia',
        moneda: 'USD',
        activo: true,
        orden: 1,
      }),
    );
    await ds.getRepository(Usuario).save(
      ds.getRepository(Usuario).create({
        nombre: 'Ana Operadora',
        correo: 'ana@escapate.test',
        password_hash: 'x',
        roles: ['operador'],
      }),
    );

    const reserva = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000002',
        fecha_tour_id: fecha.id,
        estado: 'confirmada',
        estado_pago: 'parcial',
        total_usd: '200.00',
        aprobado_usd: '50.00',
        cupo_estado: 'vendido',
        cupo_pasajeros: 1,
        creada_por: usuarioId,
        ultima_actividad_en: new Date(),
      }),
    );
    reservaId = reserva.id;
  });

  it('efectivo: rechaza un monto mayor al saldo pendiente', async () => {
    await assert.rejects(
      () => service.registrarPagoEfectivo(reservaId, { monto: '160.00' }, usuarioId),
      (error: { codigo?: string; status?: number; message?: string }) => {
        assert.equal(error.status, 422);
        assert.equal(error.codigo, 'MONTO_EXCEDE_SALDO');
        assert.match(String(error.message), /150\.00/);
        return true;
      },
    );
    assert.equal(await ds.getRepository(Pago).count(), 0);
  });

  it('efectivo: acepta el monto que cubre justo el saldo y genera el comprobante', async () => {
    const resp = await service.registrarPagoEfectivo(reservaId, { monto: '150.00' }, usuarioId);

    assert.equal(resp.ok, true);
    assert.ok(resp.pago_id);
    const pagos = await ds.getRepository(Pago).find();
    assert.equal(pagos.length, 1);
    assert.equal(Number(pagos[0]!.monto), 150);
    assert.deepEqual(recibos, [pagos[0]!.id]);
  });

  it('efectivo: bloquea nuevos pagos cuando la reserva está liquidada', async () => {
    await ds.getRepository(Reserva).update({ id: reservaId }, { aprobado_usd: '200.00' });

    await assert.rejects(
      () => service.registrarPagoEfectivo(reservaId, { monto: '10.00' }, usuarioId),
      (error: { codigo?: string; status?: number }) => {
        assert.equal(error.status, 422);
        assert.equal(error.codigo, 'RESERVA_LIQUIDADA');
        return true;
      },
    );
    assert.equal(await ds.getRepository(Pago).count(), 0);
  });

  it('transferencia: rechaza un abono en bolívares que supera el saldo en USD', async () => {
    // 150 USD de saldo × 100 Bs/USD = 15.000 Bs. Se intenta 15.001 Bs.
    await assert.rejects(
      () =>
        service.registrarPagoReserva(
          reservaId,
          { metodo_clave: 'transferencia', monto: '15001', moneda: 'VES' },
          usuarioId,
        ),
      (error: { codigo?: string; status?: number }) => {
        assert.equal(error.status, 422);
        assert.equal(error.codigo, 'MONTO_EXCEDE_SALDO');
        return true;
      },
    );
  });

  it('transferencia: registra el abono dentro del saldo y guarda el equivalente en USD', async () => {
    const resp = await service.registrarPagoReserva(
      reservaId,
      { metodo_clave: 'transferencia', monto: '5000', moneda: 'VES', referencia: 'REF-9' },
      usuarioId,
    );

    assert.equal(resp.ok, true);
    const pago = await ds.getRepository(Pago).findOneByOrFail({ id: resp.pago_id });
    assert.equal(pago.moneda, 'VES');
    assert.equal(Number(pago.monto_usd_equivalente), 50);
    assert.equal(pago.estado, 'aprobado');
    assert.ok(recibos.includes(pago.id));
  });

  it('transferencia: bloquea el pago cuando ya no queda saldo', async () => {
    await ds.getRepository(Reserva).update({ id: reservaId }, { aprobado_usd: '200.00' });

    await assert.rejects(
      () =>
        service.registrarPagoReserva(
          reservaId,
          { metodo_clave: 'transferencia', monto: '10', moneda: 'USD' },
          usuarioId,
        ),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'RESERVA_LIQUIDADA');
        return true;
      },
    );
  });
});
