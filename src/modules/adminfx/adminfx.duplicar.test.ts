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
import { CatalogoService } from '../catalogo/catalogo.service';
import { aplicarDocumentoTour, type DocumentoTour } from '../catalogo/documento';
import { ToursService } from '../tours/tours.service';
import { AdminFxService } from './adminfx.service';

/**
 * `POST /adminfx/tours/:id/duplicar` — clon profundo vía documento.
 *
 * Regresión: la copia anterior sólo duplicaba la fila `tour` — sin puntos,
 * sin matriz de precios y sin formulario — y no podía activarse jamás.
 * Ahora el clon nace con todo el agregado y sólo cambia lo que el caller
 * pasa como override (mismo tour, otra fecha, otro precio).
 */
describe('AdminFxService.duplicarTour', () => {
  let ds: DataSource;
  let service: AdminFxService;
  let catalogo: CatalogoService;

  const usuarioId = uuidv7();
  let origenId = '';

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  const documento = (): DocumentoTour => ({
    clave: 'morrocoy-cayo-sombrero',
    nombre: 'Morrocoy · Cayo Sombrero',
    tipo: 'full_day',
    duracion: { dias: 1, noches: 0 },
    familia: 'Morrocoy',
    politica: 'full_day',
    terminos: 'escapate-v1',
    hora_salida: '21:00',
    reserva_usd: 20,
    cupos: 40,
    descripcion: 'Full day a Cayo Sombrero.',
    puntos: [
      { clave: 'guatire_kiosco', hora: '21:00' },
      { clave: 'caracas_terminal', hora: '22:00', confirmar_hora: true },
    ],
    precios: { adulto: 60, nino: 60, tercera_edad: 60, infante: 0 },
    fechas: ['2026-12-19'],
    incluye: ['Desayuno + bebida', 'Almuerzo playero + bebida'],
    no_incluye: [],
    itinerario: [],
    notas: [],
  });

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: TODAS_ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();

    catalogo = new CatalogoService(
      ds,
      repo(Tour),
      repo(TourPrecio),
      repo(TourPuntoAbordaje),
      repo(TourFormVersion),
      repo(FechaTour),
      repo(Tarifa),
      repo(PuntoSalida),
      repo(PoliticaCancelacion),
      repo(PlantillaTerminos),
    );
    const toursService = new ToursService(
      repo(Tour),
      repo(TourPuntoAbordaje),
      repo(TourFormVersion),
      repo(FechaTour),
      repo(PlantillaTerminosVersion),
      repo(Tarifa),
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
      {} as never,
      toursService,
      catalogo,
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
    for (const t of ['tarifa', 'cupo_opcion', 'fecha_tour', 'tour_form_version', 'tour_punto_abordaje', 'tour_precio', 'tour', 'audit_log', 'politica_cancelacion', 'plantilla_terminos_version', 'plantilla_terminos', 'punto_salida']) {
      await ds.query(`DELETE FROM "${t}"`);
    }

    const politica = await repo(PoliticaCancelacion).save(
      repo(PoliticaCancelacion).create({
        clave: 'full_day',
        nombre: 'Política Full Days',
        tramos: [{ dias_min: 7, dias_max: null, reembolso_pct: 100 }],
      }),
    );
    void politica;
    const plantilla = await repo(PlantillaTerminos).save(
      repo(PlantillaTerminos).create({ clave: 'escapate-v1', nombre: 'Términos Escapate' }),
    );
    await repo(PlantillaTerminosVersion).save(
      repo(PlantillaTerminosVersion).create({
        plantilla_id: plantilla.id,
        version: 1,
        contenido: 'Condiciones generales.',
        hash_sha256: 'hash',
        estado: 'publicada',
        publicada_en: new Date(),
      }),
    );
    await repo(PuntoSalida).save([
      repo(PuntoSalida).create({
        clave: 'guatire_kiosco',
        nombre: 'Kiosco Guatire',
        hora: '21:00',
        ciudad: 'Guatire',
        seleccionable: true,
        orden: 0,
        activo: true,
      }),
      repo(PuntoSalida).create({
        clave: 'caracas_terminal',
        nombre: 'Terminal Caracas',
        hora: '22:00',
        ciudad: 'Caracas',
        seleccionable: false,
        orden: 1,
        activo: true,
      }),
    ]);

    const ctx = {
      politicas: new Map([['full_day', politica.id]]),
      terminos: new Map([['escapate-v1', plantilla.id]]),
      puntos: new Map((await repo(PuntoSalida).find()).map((p) => [p.clave, p])),
      autorId: usuarioId,
    };
    const { tourId } = await ds.transaction((em) => aplicarDocumentoTour(em, documento(), ctx));
    origenId = tourId;
    // Campos que el documento no modela: el clon los hereda de la fila.
    const origen = await repo(Tour).findOneOrFail({ where: { id: origenId } });
    origen.imagenes = [{ url: 'https://cdn/img.jpg', alt: 'playa' }] as never;
    origen.documento_menores = 'requerido';
    origen.max_pasajeros_reserva = 10;
    await repo(Tour).save(origen);
  });

  it('clona el agregado completo: mismo tour, otra fecha, otro precio', async () => {
    const clon = (await service.duplicarTour(
      origenId,
      {
        nombre: 'Servicio Privado Cayo Sombrero',
        precios: { adulto: 120, nino: 120, tercera_edad: 120 },
        fechas: ['2026-12-20'],
      },
      usuarioId,
    )) as { id: string; nombre: string; estado: string; clave: string };

    assert.equal(clon.nombre, 'Servicio Privado Cayo Sombrero');
    assert.equal(clon.clave, 'servicio-privado-cayo-sombrero');
    assert.equal(clon.estado, 'borrador');

    // Puntos con la hora del tour, igual que el origen.
    const puntos = await repo(TourPuntoAbordaje).find({
      where: { tour_id: clon.id },
      order: { orden: 'ASC' },
    });
    assert.equal(puntos.length, 2);
    assert.equal(puntos[0].clave, 'guatire_kiosco');
    assert.equal(puntos[0].hora, '21:00');
    assert.equal(puntos[1].confirmar_hora, true);

    // Matriz 120/120/120/0: el precio nuevo manda, infante hereda 0.
    const precios = await repo(TourPrecio).find({ where: { tour_id: clon.id } });
    assert.equal(precios.length, 4);
    assert.equal(Number(precios.find((p) => p.categoria === 'adulto')?.precio_usd), 120);
    assert.equal(Number(precios.find((p) => p.categoria === 'infante')?.precio_usd), 0);

    // Sólo la salida pedida (la del origen NO se hereda) y publicada con tarifas.
    const fechas = await repo(FechaTour).find({ where: { tour_id: clon.id } });
    assert.deepEqual(fechas.map((f) => f.fecha_salida), ['2026-12-20']);
    assert.equal(fechas[0].estado, 'publicada');
    assert.equal(fechas[0].cupos_total, 40);
    const tarifas = await repo(Tarifa).find({ where: { fecha_tour_id: fechas[0].id } });
    assert.equal(tarifas.length, 4);
    assert.equal(Number(tarifas.find((t) => t.categoria === 'adulto')?.precio_usd), 120);

    // Formulario publicado con la definición exacta del origen.
    const formClon = await repo(TourFormVersion).findOneOrFail({
      where: { tour_id: clon.id, estado: 'publicada' },
    });
    const formOrigen = await repo(TourFormVersion).findOneOrFail({
      where: { tour_id: origenId, estado: 'publicada' },
    });
    assert.deepEqual(formClon.definicion, formOrigen.definicion);

    // Campos fuera del documento se heredan de la fila.
    const fila = await repo(Tour).findOneOrFail({ where: { id: clon.id } });
    assert.equal(fila.documento_menores, 'requerido');
    assert.equal(fila.max_pasajeros_reserva, 10);
    assert.equal((fila.imagenes as unknown[]).length, 1);
    assert.ok(fila.politica_cancelacion_id);
    assert.ok(fila.plantilla_terminos_id);

    // Auditoría de la clonación.
    const audit = await repo(AuditLog).findOne({ where: { entidad_id: clon.id } });
    assert.equal(audit?.accion, 'tour.duplicado');
  });

  it('con activar:true el clon nace activo (cumple los requisitos)', async () => {
    const clon = (await service.duplicarTour(
      origenId,
      {
        nombre: 'Servicio Privado Cayo Sombrero',
        precios: { adulto: 120, nino: 120, tercera_edad: 120, infante: 0 },
        fechas: ['2026-12-20'],
        activar: true,
      },
      usuarioId,
    )) as { id: string; estado: string };

    assert.equal(clon.estado, 'activo');
  });

  it('sin overrides genera «(copia)» con clave nueva y sin salidas', async () => {
    const clon = (await service.duplicarTour(origenId, {}, usuarioId)) as {
      id: string;
      nombre: string;
      clave: string;
      estado: string;
    };

    assert.equal(clon.nombre, 'Morrocoy · Cayo Sombrero (copia)');
    assert.equal(clon.clave, 'morrocoy-cayo-sombrero-copia');
    assert.equal(clon.estado, 'borrador');
    assert.equal(await repo(FechaTour).count({ where: { tour_id: clon.id } }), 0);
    assert.equal(await repo(TourPrecio).count({ where: { tour_id: clon.id } }), 4);
  });

  it('rechaza una clave que ya usa otro tour', async () => {
    await assert.rejects(
      service.duplicarTour(origenId, { clave: 'morrocoy-cayo-sombrero' }, usuarioId),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'VALIDACION');
        return true;
      },
    );
  });
});
