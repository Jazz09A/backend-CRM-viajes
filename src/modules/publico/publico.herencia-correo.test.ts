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
import { indiceDocumento } from '../../common/datos-sensibles';
import type { ReservaStateMachine } from '../reservas/reserva-state-machine';
import type { ConfiguracionService } from '../configuracion/configuracion.service';
import { RelojFijo } from '../../common/reloj';
import { PublicoService } from './publico.service';

/**
 * Herencia de la verificación OTP del correo del titular (`guardarTitular`).
 *
 * Regla: el correo se verifica una sola vez por persona+correo. Si el mismo
 * documento ya tuvo ese correo verificado como titular de otra reserva, la
 * reserva nueva hereda la verificación y el cliente no repite el OTP.
 */
describe('PublicoService.guardarTitular — herencia de correo verificado', () => {
  let ds: DataSource;
  let service: PublicoService;
  let fechaId = '';
  let seqRef = 0;

  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  // resolverPorToken se sustituye: el test controla la reserva directamente.
  let reservaActual: Reserva;
  const stateMachineStub = {
    resolverPorToken: async () => ({ reserva: reservaActual, enlace: null }),
    ventanaInactividad: async () => new Date(Date.now() + 3600_000),
  } as unknown as ReservaStateMachine;

  const configServiceStub = {
    listar: async () => ({}),
    obtener: async () => null,
  } as unknown as ConfiguracionService;

  const correoStub = { habilitado: true };

  const DOC = '12345678';
  const CORREO = 'juan@example.com';

  const datosTitular = (overrides: Record<string, unknown> = {}) => ({
    nombre: 'Juan Pérez',
    tipo_doc: 'V',
    documento: DOC,
    fecha_nacimiento: '1990-05-14',
    correo: CORREO,
    telefono: '+584121234567',
    contacto_emergencia_nombre: 'María Pérez',
    contacto_emergencia_telefono: '+584141234567',
    ...overrides,
  });

  async function crearReservaConTitular(opts: {
    estado?: Reserva['estado'];
    correoVerificado?: string | null;
    correoTitular?: string | null;
    documento?: string;
  }): Promise<Reserva> {
    const reserva = await repo(Reserva).save(
      repo(Reserva).create({
        ref_corta: `T${String(++seqRef).padStart(7, "0")}`,
        fecha_tour_id: fechaId,
        estado: opts.estado ?? 'en_registro',
        ultima_actividad_en: new Date(),
        creada_por: uuidv7(),
        correo_verificado: opts.correoVerificado ?? null,
        correo_verificado_en: opts.correoVerificado ? new Date() : null,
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
    if (opts.documento) {
      await repo(Pasajero).save(
        repo(Pasajero).create({
          reserva_id: reserva.id,
          orden: 0,
          es_titular: true,
          ref_cliente: uuidv7(),
          nombre: 'Titular previo',
          tipo_doc: 'V',
          documento_idx: indiceDocumento('V', opts.documento),
          correo: opts.correoTitular ?? null,
          categoria: 'adulto',
          respuestas: {},
        }),
      );
    }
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
      correoStub as never,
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
    correoStub.habilitado = true;
    for (const e of [Reserva, EnlaceReserva, Pasajero, Cliente, Tarifa, FechaTour, Tour]) {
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
  });

  it('hereda la verificación cuando el mismo documento ya verificó ese correo en otra reserva', async () => {
    await crearReservaConTitular({
      estado: 'confirmada',
      correoVerificado: CORREO,
      correoTitular: CORREO,
      documento: DOC,
    });
    reservaActual = await crearReservaConTitular({});

    const resp = await service.guardarTitular('token-falso', datosTitular());

    assert.equal(resp.correo_verificado, CORREO);
    const guardada = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    assert.equal(guardada.correo_verificado, CORREO);
    assert.ok(guardada.correo_verificado_en);
  });

  it('no hereda con el mismo correo pero documento distinto', async () => {
    await crearReservaConTitular({
      estado: 'confirmada',
      correoVerificado: CORREO,
      correoTitular: CORREO,
      documento: DOC,
    });
    reservaActual = await crearReservaConTitular({});

    const resp = await service.guardarTitular('token-falso', datosTitular({ documento: '87654321' }));

    assert.equal(resp.correo_verificado, null);
    const guardada = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    assert.equal(guardada.correo_verificado, null);
  });

  it('no hereda con el mismo documento pero correo distinto', async () => {
    await crearReservaConTitular({
      estado: 'confirmada',
      correoVerificado: CORREO,
      correoTitular: CORREO,
      documento: DOC,
    });
    reservaActual = await crearReservaConTitular({});

    const resp = await service.guardarTitular(
      'token-falso',
      datosTitular({ correo: 'otro@example.com' }),
    );

    assert.equal(resp.correo_verificado, null);
  });

  it('no hereda si el titular previo cambió de correo (el verificado ya no es el suyo)', async () => {
    // La reserva previa tiene correo_verificado pero el titular ya no lo usa:
    // la verificación pertenece a otra persona y no debe arrastrarse.
    await crearReservaConTitular({
      estado: 'confirmada',
      correoVerificado: CORREO,
      correoTitular: 'cambiado@example.com',
      documento: DOC,
    });
    reservaActual = await crearReservaConTitular({});

    const resp = await service.guardarTitular('token-falso', datosTitular());

    assert.equal(resp.correo_verificado, null);
  });

  it('limpia la verificación heredada si el correo cambia a uno nunca verificado', async () => {
    await crearReservaConTitular({
      estado: 'confirmada',
      correoVerificado: CORREO,
      correoTitular: CORREO,
      documento: DOC,
    });
    reservaActual = await crearReservaConTitular({});

    const primera = await service.guardarTitular('token-falso', datosTitular());
    assert.equal(primera.correo_verificado, CORREO);

    const segunda = await service.guardarTitular(
      'token-falso',
      datosTitular({ correo: 'nuevo@example.com' }),
    );

    assert.equal(segunda.correo_verificado, null);
    const guardada = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    assert.equal(guardada.correo_verificado, null);
    assert.equal(guardada.correo_verificado_en, null);
  });

  it('mantiene la verificación de esta misma reserva cuando el correo no cambia', async () => {
    reservaActual = await crearReservaConTitular({ correoVerificado: CORREO });

    const resp = await service.guardarTitular('token-falso', datosTitular());

    assert.equal(resp.correo_verificado, CORREO);
  });

  it('con correo deshabilitado no hereda ni marca verificación', async () => {
    correoStub.habilitado = false;
    await crearReservaConTitular({
      estado: 'confirmada',
      correoVerificado: CORREO,
      correoTitular: CORREO,
      documento: DOC,
    });
    reservaActual = await crearReservaConTitular({});

    const resp = await service.guardarTitular('token-falso', datosTitular());

    assert.equal(resp.correo_verificado, null);
    const guardada = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    assert.equal(guardada.correo_verificado, null);
  });

  it('con correo deshabilitado completa titular sin OTP y expone el flag', async () => {
    correoStub.habilitado = false;
    reservaActual = await crearReservaConTitular({});

    await service.guardarTitular('token-falso', datosTitular());
    const titular = await repo(Pasajero).findOneByOrFail({
      reserva_id: reservaActual.id,
      es_titular: true,
    });
    titular.documento_imagen_id = 'archivo-prueba';
    await repo(Pasajero).save(titular);

    const respuesta = await service.reserva('token-falso');
    assert.equal(
      (respuesta['config'] as Record<string, unknown>)['correo_habilitado'],
      false,
    );

    const paso = await service.completarPaso('token-falso', 'titular', {});
    assert.equal(paso['paso_actual'], 'acompanantes');
    const guardada = await repo(Reserva).findOneByOrFail({ id: reservaActual.id });
    assert.equal(guardada.pasos_completados?.['titular'] !== undefined, true);
  });
});
