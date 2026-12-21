import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EnlaceReserva, FechaTour, Pasajero, Reserva } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import { cifrarTexto, indiceDocumento } from '../../../common/datos-sensibles';
import { GuardarTitularUC } from './guardar-titular';
import { ConfigFake, RepoFake, SmFake } from '../../reservas/application/testing/fakes';
import { ArchivoFake, ClienteFake, CorreoEstadoFake } from './testing/fakes';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';

const AHORA = new Date('2026-12-15T10:00:00Z');
const FECHA = '2027-06-20';

const reservaDe = (parcial: Partial<Reserva> = {}): Reserva =>
  ({
    id: 'res-1',
    estado: 'en_registro',
    estado_pago: 'pendiente',
    version: 3,
    fecha_tour_id: 'ft-1',
    ...parcial,
  }) as Reserva;

const enlaceDe = (): EnlaceReserva => ({ id: 'enl-1', reserva_id: 'res-1', estado: 'usado' }) as EnlaceReserva;

const bodyOk = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  nombre: 'Ana Pérez',
  tipo_doc: 'V',
  documento: '12345678',
  fecha_nacimiento: '1990-05-10',
  correo: 'ana@example.com',
  telefono: '+584121234567',
  ...extra,
});

const armar = (
  reserva: Reserva,
  opciones: {
    pasajeros?: Pasajero[];
    correoHabilitado?: boolean;
    ventana?: Date;
  } = {},
) => {
  const repo = new RepoFake();
  repo.reservas.set(reserva.id, reserva);
  repo.pasajeros.push(...(opciones.pasajeros ?? []));
  repo.fechas.set('ft-1', { id: 'ft-1', tour_id: 't-1', fecha_salida: FECHA } as FechaTour);
  const sm = new SmFake();
  sm.resolucion = { reserva, enlace: enlaceDe() };
  if (opciones.ventana) sm.ventana = opciones.ventana;
  const clientes = new ClienteFake();
  const archivos = new ArchivoFake();
  const config = new ConfigFake();
  const correo = new CorreoEstadoFake(opciones.correoHabilitado ?? false);
  const uc = new GuardarTitularUC(
    repo,
    sm as unknown as ReservaStateMachine,
    clientes,
    archivos,
    config,
    correo,
    new RelojFijo(AHORA),
  );
  return { repo, sm, clientes, archivos, uc };
};

describe('GuardarTitularUC', () => {
  it('guarda el titular: cifra documento, calcula edad y sube versión', async () => {
    const reserva = reservaDe();
    const { repo, uc } = armar(reserva);

    const res = await uc.ejecutar('tok', bodyOk(), 3);

    assert.equal(res.version, 4);
    const titular = repo.pasajeros.find((p) => p.es_titular)!;
    assert.equal(titular.nombre, 'Ana Pérez');
    assert.equal(titular.tipo_doc, 'V');
    assert.ok(titular.documento_enc); // cifrado, no claro
    assert.ok(titular.documento_idx); // índice ciego HMAC
    assert.equal(titular.documento_ultimos4, '5678');
    assert.equal(titular.edad_al_viaje, 37);
    assert.equal(reserva.version, 4);
    assert.ok(reserva.ultima_actividad_en);
  });

  it('reserva cerrada → RESERVA_CERRADA sin tocar pasajeros', async () => {
    const { repo, uc } = armar(reservaDe({ estado: 'cancelada' }));

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'RESERVA_CERRADA',
    );
    assert.equal(repo.pasajeros.length, 0);
  });

  it('versión desactualizada → VERSION_DESACTUALIZADA', async () => {
    const { uc } = armar(reservaDe({ version: 5 }));

    await assert.rejects(
      uc.ejecutar('tok', bodyOk(), 3),
      (e) => e instanceof DomainError && e.codigo === 'VERSION_DESACTUALIZADA',
    );
  });

  it('hold expirado → transiciona a expirar y lanza RESERVA_EXPIRADA', async () => {
    const reserva = reservaDe({ expira_en: new Date('2026-12-15T09:00:00Z') });
    const { sm, uc } = armar(reserva);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'RESERVA_EXPIRADA',
    );
    assert.equal(sm.transiciones[0]?.evento, 'expirar');
  });

  it('hold vigente en estado en_registro refresca la ventana de inactividad', async () => {
    const ventana = new Date('2026-12-15T12:00:00Z');
    const reserva = reservaDe({ expira_en: new Date('2026-12-15T11:00:00Z') });
    const { uc } = armar(reserva, { ventana });

    await uc.ejecutar('tok', bodyOk(), 3);

    assert.equal(reserva.expira_en?.getTime(), ventana.getTime());
  });

  it('titular menor de edad → TITULAR_MENOR_DE_EDAD', async () => {
    const { uc } = armar(reservaDe());

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ fecha_nacimiento: '2015-01-01' })),
      (e) => e instanceof DomainError && e.codigo === 'TITULAR_MENOR_DE_EDAD',
    );
  });

  it('documento duplicado con un acompañante → DOCUMENTO_DUPLICADO', async () => {
    const acompanante = {
      reserva_id: 'res-1',
      es_titular: false,
      tipo_doc: 'V',
      documento_enc: cifrarTexto('12345678'),
    } as Pasajero;
    const { uc } = armar(reservaDe(), { pasajeros: [acompanante] });

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'DOCUMENTO_DUPLICADO',
    );
  });

  it('datos inválidos → VALIDACION con detalles por campo', async () => {
    const { uc } = armar(reservaDe());

    const error = await uc
      .ejecutar('tok', { nombre: '', documento: '', correo: 'no-es-correo', telefono: '' })
      .catch((e: unknown) => e);

    assert.ok(error instanceof DomainError);
    assert.equal(error.codigo, 'VALIDACION');
  });

  it('sincroniza la tabla cliente con el doc_idx del titular', async () => {
    const reserva = reservaDe();
    const { clientes, uc } = armar(reserva);

    await uc.ejecutar('tok', bodyOk(), 3);

    assert.equal(clientes.clientes.length, 1);
    assert.equal(clientes.clientes[0].nombre_ultimo, 'Pérez');
    assert.equal(reserva.cliente_id, 'cli-1');
  });

  it('foto nueva: valida tipo y la sube como documento_identidad', async () => {
    const { archivos, uc } = armar(reservaDe());

    const res = await uc.ejecutar(
      'tok',
      bodyOk({ documento_imagen: { data: Buffer.from('img').toString('base64'), tipo: 'image/png' } }),
      3,
    );

    assert.equal(archivos.subidas.length, 1);
    assert.equal(archivos.subidas[0].proposito, 'documento_identidad');
    assert.equal(res.documento_imagen_id, 'arc-1');
  });

  it('foto con formato no permitido → ARCHIVO_TIPO_INVALIDO', async () => {
    const { uc } = armar(reservaDe());

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ documento_imagen: { data: 'AAAA', tipo: 'text/plain' } })),
      (e) => e instanceof DomainError && e.codigo === 'ARCHIVO_TIPO_INVALIDO',
    );
  });

  it('correo heredado: si el mismo doc verificó ese correo en otra reserva, se hereda', async () => {
    const reserva = reservaDe({ correo_verificado: 'otro@example.com' });
    const { repo, uc } = armar(reserva, { correoHabilitado: true });
    // Titular previo en otra reserva con el mismo índice ciego y ese correo.
    const idx = indiceDocumento('V', '12345678');
    repo.pasajeros.push({
      reserva_id: 'res-previa',
      es_titular: true,
      documento_idx: idx,
      correo: 'ana@example.com',
    } as Pasajero);
    repo.reservas.set('res-previa', {
      id: 'res-previa',
      correo_verificado: 'ana@example.com',
    } as Reserva);

    const res = await uc.ejecutar('tok', bodyOk(), 3);

    assert.equal(res.correo_verificado, 'ana@example.com');
  });
});
