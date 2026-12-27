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
  FechaSobrecupo,
  FechaTour,
  Firma,
  MetodoPago,
  NotificacionPanel,
  Pasajero,
  Pago,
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
  TourPrecio,
  TourPuntoAbordaje,
  Usuario,
  Voucher,
  TODAS_ENTIDADES,
} from '../../database/entities';
import { FechasService } from '../fechas/fechas.service';
import { AdminFxService } from './adminfx.service';

/**
 * Guardado de salidas (`POST /adminfx/fechas` + `/publicar`).
 *
 * Regresión: el diálogo de salida enviaba `estado` pero el servicio lo ignoraba
 * (toda salida quedaba en borrador para siempre) y no copiaba la matriz de
 * tarifas del tour, así que la salida no se podía publicar nunca.
 */
describe('AdminFxService.guardarFecha / publicarFecha', () => {
  let ds: DataSource;
  let service: AdminFxService;

  const usuarioId = uuidv7();
  let tourId = '';

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: TODAS_ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();

    const fechasService = new FechasService(
      repo(FechaTour),
      repo(Tarifa),
      repo(CupoOpcion),
      repo(FechaSobrecupo),
      repo(Tour),
    );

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
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      fechasService,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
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
    for (const e of [Tarifa, FechaTour, TourPrecio, Tour]) {
      await ds.getRepository(e).clear();
    }

    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({
        nombre: 'Full Day Morrocoy – Cayo Sombrero',
        tipo: 'full_day',
        estado: 'activo',
      }),
    );
    tourId = tour.id;
    await ds.getRepository(TourPrecio).save(
      ['adulto', 'nino', 'tercera_edad', 'infante'].map((categoria) =>
        ds.getRepository(TourPrecio).create({
          tour_id: tourId,
          categoria: categoria as 'adulto',
          edad_min: 0,
          edad_max: 120,
          precio_usd: categoria === 'infante' ? '0.00' : '60.00',
        }),
      ),
    );
  });

  it('crea la salida publicada cuando se pide, con las tarifas del tour', async () => {
    const salida = await service.guardarFecha(
      {
        tour_id: tourId,
        fecha_salida: '2026-12-20',
        hora_salida: '21:00',
        cupos_total: 40,
        corte_venta_horas: 12,
        estado: 'publicada',
      },
      usuarioId,
    );

    assert.equal(salida.estado, 'publicada');
    const tarifas = await repo(Tarifa).find({ where: { fecha_tour_id: String(salida.id) } });
    assert.equal(tarifas.length, 4);
    assert.equal(Number(tarifas.find((t) => t.categoria === 'adulto')?.precio_usd), 60);
    assert.equal(Number(tarifas.find((t) => t.categoria === 'infante')?.precio_usd), 0);
  });

  it('publica una salida en borrador al guardarla como publicada', async () => {
    const fecha = await repo(FechaTour).save(
      repo(FechaTour).create({
        tour_id: tourId,
        fecha_salida: '2026-12-20',
        hora_salida: '21:00',
        cupos_total: 40,
        estado: 'borrador',
      }),
    );

    const salida = await service.guardarFecha(
      { id: fecha.id, tour_id: tourId, estado: 'publicada' },
      usuarioId,
    );

    assert.equal(salida.estado, 'publicada');
    assert.equal(await repo(Tarifa).count({ where: { fecha_tour_id: fecha.id } }), 4);
  });

  it('repara una salida sin tarifas y la publica vía publicarFecha', async () => {
    const fecha = await repo(FechaTour).save(
      repo(FechaTour).create({
        tour_id: tourId,
        fecha_salida: '2026-12-20',
        hora_salida: '21:00',
        cupos_total: 40,
        estado: 'borrador',
      }),
    );

    const r = await service.publicarFecha(fecha.id, usuarioId);

    assert.equal(r.ok, true);
    const actualizada = await repo(FechaTour).findOneOrFail({ where: { id: fecha.id } });
    assert.equal(actualizada.estado, 'publicada');
    assert.equal(await repo(Tarifa).count({ where: { fecha_tour_id: fecha.id } }), 4);
  });

  it('rechaza crear una salida duplicada para el mismo día', async () => {
    await repo(FechaTour).save(
      repo(FechaTour).create({
        tour_id: tourId,
        fecha_salida: '2026-12-20',
        hora_salida: '21:00',
        cupos_total: 40,
        estado: 'borrador',
      }),
    );

    await assert.rejects(
      () =>
        service.guardarFecha(
          { tour_id: tourId, fecha_salida: '2026-12-20', hora_salida: '21:00', cupos_total: 40 },
          usuarioId,
        ),
      (e: { codigo?: string }) => e.codigo === 'VALIDACION',
    );
  });

  it('no permite devolver una salida publicada a borrador', async () => {
    const fecha = await repo(FechaTour).save(
      repo(FechaTour).create({
        tour_id: tourId,
        fecha_salida: '2026-12-20',
        hora_salida: '21:00',
        cupos_total: 40,
        estado: 'publicada',
      }),
    );

    await assert.rejects(
      () => service.guardarFecha({ id: fecha.id, tour_id: tourId, estado: 'borrador' }, usuarioId),
      (e: { codigo?: string }) => e.codigo === 'TRANSICION_INVALIDA',
    );
  });

  it('cierra y reabre una salida publicada desde el guardado', async () => {
    const fecha = await repo(FechaTour).save(
      repo(FechaTour).create({
        tour_id: tourId,
        fecha_salida: '2026-12-20',
        hora_salida: '21:00',
        cupos_total: 40,
        estado: 'publicada',
      }),
    );

    const cerrada = await service.guardarFecha({ id: fecha.id, tour_id: tourId, estado: 'cerrada' }, usuarioId);
    assert.equal(cerrada.estado, 'cerrada');

    const reabierta = await service.guardarFecha({ id: fecha.id, tour_id: tourId, estado: 'publicada' }, usuarioId);
    assert.equal(reabierta.estado, 'publicada');
  });
});
