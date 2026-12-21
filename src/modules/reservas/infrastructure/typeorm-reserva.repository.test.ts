import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
import {
  EnlaceReserva,
  FechaTour,
  Firma,
  Pasajero,
  PlantillaTerminosVersion,
  Reserva,
  Tarifa,
  Tour,
  TourFormVersion,
} from '../../../database/entities';
import { TypeOrmReservaRepository } from './typeorm-reserva.repository';

const ENTIDADES = [Reserva, EnlaceReserva, Pasajero, FechaTour, Tour, TourFormVersion, Tarifa, Firma, PlantillaTerminosVersion];

describe('TypeOrmReservaRepository', () => {
  let ds: DataSource;
  let repo: TypeOrmReservaRepository;

  const tabla = <T extends object>(e: new () => T) => ds.getRepository(e);

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();
    repo = new TypeOrmReservaRepository(
      tabla(Reserva),
      tabla(EnlaceReserva),
      tabla(Pasajero),
      tabla(FechaTour),
      tabla(Tour),
      tabla(TourFormVersion),
      tabla(Tarifa),
      tabla(Firma),
      tabla(PlantillaTerminosVersion),
    );
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    for (const e of ENTIDADES) await ds.getRepository(e).clear();
  });

  const reserva = async (parcial: Partial<Reserva> = {}) =>
    tabla(Reserva).save(
      tabla(Reserva).create({
        ref_corta: 'AAAABBBB',
        fecha_tour_id: 'ft-1',
        estado: 'enlace_creado',
        estado_pago: 'sin_pago',
        cupo_estado: 'ninguno',
        creada_por: 'u-1',
        ultima_actividad_en: new Date(),
        ...parcial,
      } as Reserva),
    );

  it('crearReserva/buscarReserva hacen el roundtrip', async () => {
    const creada = await repo.crearReserva({
      ref_corta: 'ZZZZYYYY',
      fecha_tour_id: 'ft-1',
      estado: 'enlace_creado',
      estado_pago: 'sin_pago',
      creada_por: 'u-1',
      ultima_actividad_en: new Date(),
    });
    const hallada = await repo.buscarReserva(creada.id);
    assert.equal(hallada?.ref_corta, 'ZZZZYYYY');
    assert.equal(await repo.buscarReserva('no-existe'), null);
  });

  it('listarReservasAdmin filtra por estados, estado_pago y texto libre', async () => {
    await reserva({ id: 'r-1', ref_corta: 'REFAAA11', estado: 'enlace_creado', estado_pago: 'sin_pago' });
    await reserva({ id: 'r-2', ref_corta: 'REFBBB22', estado: 'confirmada', estado_pago: 'pagado' });
    await reserva({ id: 'r-3', ref_corta: 'REFCCC33', estado: 'cancelada', estado_pago: 'sin_pago' });

    const porEstado = await repo.listarReservasAdmin({ estados: ['confirmada'] });
    assert.deepEqual(porEstado.map((r) => r.id), ['r-2']);

    const porEstados = await repo.listarReservasAdmin({ estados: ['enlace_creado', 'cancelada'] });
    assert.equal(porEstados.length, 2);

    const porPago = await repo.listarReservasAdmin({ estadosPago: ['pagado'] });
    assert.deepEqual(porPago.map((r) => r.id), ['r-2']);

    const porTexto = await repo.listarReservasAdmin({ q: 'REFBBB' });
    assert.deepEqual(porTexto.map((r) => r.id), ['r-2']);

    const porFecha = await repo.listarReservasAdmin({ fechaTourId: 'ft-otra' });
    assert.equal(porFecha.length, 0);
  });

  it('revocarEnlacesVigentes solo toca los vigentes y deja traza', async () => {
    const ahora = new Date('2026-12-15T12:00:00Z');
    const crear = (id: string, estado: EnlaceReserva['estado']) =>
      tabla(EnlaceReserva).save(
        tabla(EnlaceReserva).create({
          id,
          reserva_id: 'r-1',
          token_hash: `hash-${id}`,
          estado,
          expira_en: new Date('2027-01-01T00:00:00Z'),
          creado_por: 'u-1',
        } as EnlaceReserva),
      );
    await crear('e-1', 'vigente');
    await crear('e-2', 'usado');
    await crear('e-3', 'vigente');
    await tabla(EnlaceReserva).save(
      tabla(EnlaceReserva).create({
        id: 'e-x',
        reserva_id: 'r-otra',
        token_hash: 'hash-e-x',
        estado: 'vigente',
        expira_en: new Date('2027-01-01T00:00:00Z'),
        creado_por: 'u-1',
      } as EnlaceReserva),
    );

    await repo.revocarEnlacesVigentes('r-1', ahora, 'u-admin');

    const enlaces = await tabla(EnlaceReserva).find({ order: { id: 'ASC' } });
    const porId = new Map(enlaces.map((e) => [e.id, e]));
    assert.equal(porId.get('e-1')?.estado, 'revocado');
    assert.equal(porId.get('e-3')?.estado, 'revocado');
    assert.equal(porId.get('e-1')?.revocado_por, 'u-admin');
    assert.equal(String(porId.get('e-1')?.revocado_en), String(ahora));
    assert.equal(porId.get('e-2')?.estado, 'usado');
    assert.equal(porId.get('e-x')?.estado, 'vigente');
  });

  it('buscarFormVersionPublicada devuelve la publicada más reciente', async () => {
    const crear = (version: number, estado: TourFormVersion['estado']) =>
      tabla(TourFormVersion).save(
        tabla(TourFormVersion).create({
          tour_id: 't-1',
          version,
          estado,
          definicion: {},
          hash: `h${version}`,
        } as TourFormVersion),
      );
    await crear(1, 'publicada');
    await crear(3, 'publicada');
    await crear(4, 'borrador');

    const v = await repo.buscarFormVersionPublicada('t-1');
    assert.equal(v?.version, 3);
    assert.equal(await repo.buscarFormVersionPublicada('t-sin-form'), null);
  });

  it('listarPasajeros ordena por orden ASC y listarEnlaces por creado_en DESC', async () => {
    await reserva({ id: 'r-1' });
    const crearPasajero = (orden: number) =>
      tabla(Pasajero).save(
        tabla(Pasajero).create({
          reserva_id: 'r-1',
          orden,
          nombre: `P${orden}`,
          respuestas: {},
        } as Pasajero),
      );
    await crearPasajero(2);
    await crearPasajero(1);

    const pasajeros = await repo.listarPasajeros('r-1');
    assert.deepEqual(pasajeros.map((p) => p.orden), [1, 2]);

    const crearEnlace = (id: string, creado_en: Date) =>
      tabla(EnlaceReserva).save(
        tabla(EnlaceReserva).create({
          id,
          reserva_id: 'r-1',
          token_hash: `hash-${id}`,
          estado: 'vigente',
          expira_en: new Date('2027-01-01T00:00:00Z'),
          creado_por: 'u-1',
          creado_en,
          actualizado_en: creado_en,
        } as EnlaceReserva),
      );
    await crearEnlace('e-1', new Date('2026-01-01T00:00:00Z'));
    await crearEnlace('e-2', new Date('2026-06-01T00:00:00Z'));

    const enlaces = await repo.listarEnlaces('r-1');
    assert.deepEqual(enlaces.map((e) => e.id), ['e-2', 'e-1']);
  });
});
