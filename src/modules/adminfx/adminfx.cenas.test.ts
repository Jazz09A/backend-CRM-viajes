import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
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
  TourPuntoAbordaje,
  Tour,
  TourFormVersion,
  Usuario,
  Voucher,
  TODAS_ENTIDADES,
} from '../../database/entities';
import { AdminFxService } from './adminfx.service';

/**
 * Cenas del viaje (`PUT /adminfx/tours/:id`): contenido descriptivo que sólo
 * existe en tours `full_day`.
 */
describe('AdminFxService.guardarTour (cenas)', () => {
  let ds: DataSource;
  let service: AdminFxService;

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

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
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { generarEnSegundoPlano: async () => undefined } as never,
    );
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    await ds.getRepository(Tour).clear();
  });

  const cenas = [{ hora: '19:30', titulo: 'Cena de grupo', detalle: 'Parrilla en el hotel' }];

  it('guarda cenas en un tour full_day', async () => {
    const creado = await service.guardarTour(null, {
      nombre: 'Choroní · Full Day',
      tipo: 'full_day',
      cenas,
    });
    const tour = await ds.getRepository(Tour).findOneByOrFail({ id: String(creado.id) });
    assert.deepEqual(tour.cenas, cenas);
    assert.deepEqual(creado.cenas, cenas);
  });

  const esValidacion = (mensaje: RegExp) =>
    (error: { codigo?: string; getResponse?: () => { mensaje?: string } }) => {
      assert.equal(error.codigo, 'VALIDACION');
      assert.match(String(error.getResponse?.().mensaje ?? ''), mensaje);
      return true;
    };

  it('rechaza cenas al crear un tour que no es full_day', async () => {
    await assert.rejects(
      service.guardarTour(null, {
        nombre: 'Multi día',
        tipo: 'multi_dia',
        cenas,
      }),
      esValidacion(/Las cenas sólo aplican a viajes Full Day/),
    );
  });

  it('rechaza agregar cenas a un tour multi_dia existente', async () => {
    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({ nombre: 'Multi día', tipo: 'multi_dia' }),
    );
    await assert.rejects(
      service.guardarTour(tour.id, { cenas }),
      esValidacion(/Las cenas sólo aplican a viajes Full Day/),
    );
  });

  it('bloquea cambiar el tipo si el tour tiene cenas', async () => {
    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({
        nombre: 'Full day',
        tipo: 'full_day',
        cenas,
      }),
    );
    await assert.rejects(
      service.guardarTour(tour.id, { tipo: 'multi_dia' }),
      esValidacion(/Quita las cenas antes de cambiar el tipo/),
    );
  });

  it('permite cambiar el tipo en el mismo guardado que quita las cenas', async () => {
    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({
        nombre: 'Full day',
        tipo: 'full_day',
        cenas,
      }),
    );
    await service.guardarTour(tour.id, { tipo: 'multi_dia', cenas: [] });
    const actualizado = await ds.getRepository(Tour).findOneByOrFail({ id: tour.id });
    assert.equal(actualizado.tipo, 'multi_dia');
    assert.deepEqual(actualizado.cenas, []);
  });
});
