import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import {
  Archivo,
  Cliente,
  CupoOpcion,
  EnlaceReserva,
  FechaTour,
  Firma,
  Idempotencia,
  MetodoPago,
  Pasajero,
  Pago,
  PlantillaTerminos,
  PlantillaTerminosVersion,
  PoliticaCancelacion,
  PuntoSalida,
  Reserva,
  ReservaAjuste,
  ReservaLinea,
  Tarifa,
  TasaCambio,
  Tour,
  TourFormVersion,
  TourPuntoAbordaje,
  Voucher,
  TODAS_ENTIDADES,
} from '../../database/entities';
import { DomainError } from '../../common/errors';
import { cifrarTexto } from '../../common/datos-sensibles';
import type { ReservaStateMachine } from '../reservas/reserva-state-machine';
import type { ConfiguracionService } from '../configuracion/configuracion.service';
import { RelojFijo } from '../../common/reloj';
import { PublicoService } from './publico.service';

/**
 * `guardarRespuestas` y `completarPaso('preguntas')`: contrato de errores por
 * pasajero (`campo` + `pasajero_ref` separados) y rechazo explícito de claves
 * `por_pasajero` que no corresponden a ningún pasajero (antes se ignoraban en
 * silencio y el paso fallaba después con 422 confuso).
 */
describe('PublicoService — respuestas del formulario', () => {
  let ds: DataSource;
  let service: PublicoService;
  let fechaId = '';
  let formVersionId = '';
  let seqRef = 0;

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  let reservaActual: Reserva;
  const stateMachineStub = {
    resolverPorToken: async () => ({ reserva: reservaActual, enlace: null }),
    ventanaInactividad: async () => new Date(Date.now() + 3600_000),
  } as unknown as ReservaStateMachine;

  const configServiceStub = {
    // La bandera debe existir como `false` para que los campos de comida se
    // sirvan y se validen (sin ella `camposFormulario` los filtra).
    listar: async () => ({ comidas_deshabilitadas: false }),
    obtener: async () => null,
  } as unknown as ConfiguracionService;

  const REF_TITULAR = 'ref-titular-1';

  const CAMPOS_FORM = [
    {
      id: 'desayuno',
      label: 'Desayuno',
      tipo: 'select',
      alcance: 'por_pasajero',
      obligatorio: true,
      aplica_a: ['Adulto'],
      grupo: 'comida',
      opciones: [{ valor: 'cazon', label: 'Cazón' }],
    },
    {
      id: 'comentarios',
      label: 'Comentarios',
      tipo: 'texto',
      alcance: 'por_reserva',
      obligatorio: false,
    },
  ];

  async function crearReservaConForm(): Promise<Reserva> {
    const reserva = await repo(Reserva).save(
      repo(Reserva).create({
        ref_corta: `R${String(++seqRef).padStart(7, '0')}`,
        fecha_tour_id: fechaId,
        form_version_id: formVersionId,
        estado: 'en_registro',
        expira_en: new Date(Date.now() + 3600_000),
        ultima_actividad_en: new Date(),
        creada_por: uuidv7(),
      }),
    );
    await repo(EnlaceReserva).save(
      repo(EnlaceReserva).create({
        reserva_id: reserva.id,
        token_hash: uuidv7().replace(/-/g, ''),
        estado: 'vigente',
        expira_en: new Date(Date.now() + 86400_000),
        creado_por: uuidv7(),
      }),
    );
    await repo(Pasajero).save(
      repo(Pasajero).create({
        reserva_id: reserva.id,
        orden: 0,
        es_titular: true,
        ref_cliente: REF_TITULAR,
        nombre: 'Titular Prueba',
        tipo_doc: 'V',
        categoria: 'adulto',
        documento_enc: cifrarTexto('12345678'),
        fecha_nacimiento_enc: cifrarTexto('1990-01-01'),
        documento_imagen_id: 'arc-doc-titular',
        respuestas: {},
      }),
    );
    return reserva;
  }

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: TODAS_ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();

    service = new PublicoService(
      ds,
      repo(Reserva),
      repo(Cliente),
      repo(EnlaceReserva),
      repo(Pasajero),
      repo(FechaTour),
      repo(Tarifa),
      repo(Tour),
      repo(TourFormVersion),
      repo(PuntoSalida),
      repo(TourPuntoAbordaje),
      repo(CupoOpcion),
      repo(Firma),
      repo(Idempotencia),
      repo(Voucher),
      repo(Pago),
      repo(ReservaAjuste),
      repo(MetodoPago),
      repo(PlantillaTerminosVersion),
      repo(PlantillaTerminos),
      repo(PoliticaCancelacion),
      repo(TasaCambio),
      repo(ReservaLinea),
      repo(Archivo),
      stateMachineStub,
      configServiceStub,
      { get: () => undefined } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { habilitado: false } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new RelojFijo(new Date()),
    );
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    for (const e of [
      Reserva,
      EnlaceReserva,
      Pasajero,
      Cliente,
      Tarifa,
      FechaTour,
      Tour,
      TourFormVersion,
    ]) {
      await ds.getRepository(e).clear();
    }
    const tour = await repo(Tour).save(
      repo(Tour).create({ nombre: 'Full Day Morrocoy', tipo: 'full_day', estado: 'activo' }),
    );
    const fecha = await repo(FechaTour).save(
      repo(FechaTour).create({
        tour_id: tour.id,
        fecha_salida: '2027-01-15',
        hora_salida: '08:00',
        cupos_total: 40,
        estado: 'publicada',
      }),
    );
    fechaId = fecha.id;
    await repo(Tarifa).save(
      repo(Tarifa).create({
        fecha_tour_id: fechaId,
        categoria: 'adulto',
        edad_min: 18,
        edad_max: 120,
        precio_usd: '60.00',
      }),
    );
    const fv = await repo(TourFormVersion).save(
      repo(TourFormVersion).create({
        tour_id: tour.id,
        version: 1,
        estado: 'publicada',
        hash: 'h1',
        definicion: { campos: CAMPOS_FORM },
      }),
    );
    formVersionId = fv.id;
  });

  it('persiste respuestas globales y por pasajero (merge)', async () => {
    reservaActual = await crearReservaConForm();

    const antes = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    const resp = await service.guardarRespuestas('token', {
      globales: { comentarios: 'sin gluten' },
      por_pasajero: { [REF_TITULAR]: { desayuno: 'cazon' } },
    });
    assert.equal(resp.version, antes.version + 1);

    const pasajero = await repo(Pasajero).findOneByOrFail({ reserva_id: reservaActual.id });
    assert.equal((pasajero.respuestas as Record<string, string>)['desayuno'], 'cazon');
    const reserva = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    assert.equal((reserva.respuestas_globales as Record<string, string>)['comentarios'], 'sin gluten');
  });

  it('rechaza claves por_pasajero que no pertenecen a la reserva', async () => {
    reservaActual = await crearReservaConForm();

    await assert.rejects(
      service.guardarRespuestas('token', {
        por_pasajero: { 'ref-fantasma': { desayuno: 'cazon' } },
      }),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        assert.equal((error as DomainError).codigo, 'VALIDACION');
        return true;
      },
    );
    const pasajero = await repo(Pasajero).findOneByOrFail({ reserva_id: reservaActual.id });
    assert.deepEqual(pasajero.respuestas, {});
  });

  it('completarPaso(preguntas) devuelve campo + pasajero_ref separados', async () => {
    reservaActual = await crearReservaConForm();

    await assert.rejects(
      service.completarPaso('token', 'preguntas', {}),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        const apiError = error as DomainError;
        assert.equal(apiError.codigo, 'VALIDACION');
        const detalles = apiError.detalles ?? [];
        assert.equal(detalles.length, 1);
        assert.equal(detalles[0]?.campo, 'desayuno');
        assert.equal(detalles[0]?.pasajero_ref, REF_TITULAR);
        return true;
      },
    );
  });

  it('completarPaso(preguntas) rechaza acompañante agregado después sin datos', async () => {
    reservaActual = await crearReservaConForm();
    // Borrador autoguardado tras completar «Tu grupo»: el paso ya quedó
    // marcado, así que la compuerta de preguntas debe re-validar al grupo.
    await repo(Pasajero).save(
      repo(Pasajero).create({
        reserva_id: reservaActual.id,
        orden: 1,
        es_titular: false,
        ref_cliente: 'ref-nuevo',
        nombre: '',
        categoria: 'adulto',
        respuestas: { desayuno: 'cazon' },
      }),
    );
    await service.guardarRespuestas('token', {
      por_pasajero: { [REF_TITULAR]: { desayuno: 'cazon' } },
    });

    await assert.rejects(
      service.completarPaso('token', 'preguntas', {}),
      (error: unknown) => {
        assert.ok(error instanceof DomainError);
        const apiError = error as DomainError;
        assert.equal(apiError.codigo, 'VALIDACION');
        const detalles = apiError.detalles ?? [];
        assert.ok(detalles.length > 0);
        assert.ok(detalles.every((d) => d.pasajero_ref === 'ref-nuevo'));
        assert.ok(detalles.some((d) => d.campo === 'nombre'));
        assert.ok(detalles.some((d) => d.campo === 'documento_imagen'));
        return true;
      },
    );
  });

  it('completarPaso(preguntas) avanza cuando todo está respondido', async () => {
    reservaActual = await crearReservaConForm();
    await service.guardarRespuestas('token', {
      por_pasajero: { [REF_TITULAR]: { desayuno: 'cazon' } },
    });

    const respuesta = await service.completarPaso('token', 'preguntas', {});
    assert.equal(respuesta.paso_actual, 'resumen');
  });

  it('guardarAcompanantes no pisa respuestas guardadas con una copia vieja', async () => {
    reservaActual = await crearReservaConForm();
    const acomp = await repo(Pasajero).save(
      repo(Pasajero).create({
        reserva_id: reservaActual.id,
        orden: 1,
        es_titular: false,
        ref_cliente: 'ref-acomp-1',
        nombre: 'Acomp Prueba',
        tipo_doc: 'V',
        categoria: 'adulto',
        respuestas: { desayuno: 'cazon' },
      }),
    );

    // El cliente reenvía la lista con una copia vieja (`respuestas` vacío).
    await service.guardarAcompanantes('token', [
      {
        ref_cliente: 'ref-acomp-1',
        es_titular: false,
        nombre: 'Acomp Prueba',
        tipo_doc: 'V',
        documento: '12345678',
        fecha_nacimiento: '1990-01-01',
        categoria: 'Adulto',
        respuestas: {},
      },
    ]);

    const actualizado = await repo(Pasajero).findOneByOrFail({ id: acomp.id });
    assert.deepEqual(actualizado.respuestas, { desayuno: 'cazon' });
  });
});
