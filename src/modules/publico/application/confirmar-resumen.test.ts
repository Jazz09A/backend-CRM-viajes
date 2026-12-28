import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EnlaceReserva, Pasajero, Reserva } from '../../../database/entities';
import { cifrarTexto } from '../../../common/datos-sensibles';
import { DomainError } from '../../../common/errors';
import { RelojFijo } from '../../../common/reloj';
import { ConfirmarResumenUC } from './confirmar-resumen';
import type { ContextoFlujo } from './contexto';
import { ConfigFake, RepoFake, SmFake } from '../../reservas/application/testing/fakes';
import { ContextoFake, IdempotenciaFake } from './testing/fakes';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';

const AHORA = new Date('2026-12-15T10:00:00Z');

const reservaDe = (parcial: Partial<Reserva> = {}): Reserva =>
  ({
    id: 'res-1',
    estado: 'en_registro',
    estado_pago: 'pendiente',
    version: 4,
    fecha_tour_id: 'ft-1',
    respuestas_globales: {},
    ...parcial,
  }) as Reserva;

const enlaceDe = (): EnlaceReserva => ({ id: 'enl-1', reserva_id: 'res-1', estado: 'usado' }) as EnlaceReserva;

const pasajero = (parcial: Partial<Pasajero>): Pasajero =>
  ({
    id: `p-${Math.random().toString(36).slice(2, 8)}`,
    reserva_id: 'res-1',
    nombre: 'Ana Pérez',
    tipo_doc: 'V',
    categoria: 'adulto',
    documento_enc: cifrarTexto('12345678'),
    fecha_nacimiento_enc: cifrarTexto('1990-01-01'),
    documento_imagen_id: 'arc-doc',
    respuestas: {},
    ...parcial,
  }) as Pasajero;

const ctxDe = (reserva: Reserva, parcial: Partial<ContextoFlujo> = {}): ContextoFlujo =>
  ({
    enlace: enlaceDe(),
    reserva,
    pasajeros: [pasajero({ es_titular: true, ref_cliente: 'ref-a' }), pasajero({ ref_cliente: 'ref-b' })],
    fecha: {
      id: 'ft-1',
      tour_id: 't-1',
      estado: 'publicada',
      fecha_salida: '2027-06-20',
      cupos_total: 10,
      sobrecupo_autorizado: 0,
      cupos_vendidos: 0,
      cupos_retenidos: 0,
      unidad_precio: 'por_persona',
    },
    tour: { id: 't-1' },
    formVersion: null,
    tarifas: [{ id: 'tar-1', fecha_tour_id: 'ft-1', categoria: 'adulto', precio_usd: '100.00', edad_min: 18, edad_max: 99 }],
    cupos: [],
    puntos: [],
    puntosTour: [],
    firma: null,
    voucher: null,
    pagos: [],
    ajustes: [],
    lineas: [],
    config: new Map<string, unknown>(),
    politica: null,
    tasa: null,
    ...parcial,
  }) as ContextoFlujo;

const armar = (reserva: Reserva, ctx?: ContextoFlujo) => {
  const ctxGw = new ContextoFake();
  ctxGw.ctx = ctx ?? ctxDe(reserva);
  const repo = new RepoFake();
  repo.reservas.set(reserva.id, reserva);
  const idem = new IdempotenciaFake();
  const sm = new SmFake();
  sm.resolucion = { reserva, enlace: enlaceDe() };
  const config = new ConfigFake();
  const uc = new ConfirmarResumenUC(
    ctxGw,
    repo,
    idem,
    sm as unknown as ReservaStateMachine,
    config,
    new RelojFijo(AHORA),
  );
  return { ctxGw, repo, idem, sm, uc };
};

const bodyOk = (extra = {}) => ({ acepta_politica: true, ...extra });

describe('ConfirmarResumenUC', () => {
  it('confirma: transiciona con datos de cupo, persiste totales y devuelve respuesta', async () => {
    const reserva = reservaDe();
    const { repo, sm, uc } = armar(reserva);

    const res = await uc.ejecutar('tok', bodyOk({ version: 4, total_visto_usd: '200.00' }));

    assert.equal(res.total_usd, '200.00');
    const t = sm.transiciones[0];
    assert.equal(t.evento, 'confirmar_resumen');
    const datos = (t.ctx as { datos: Record<string, unknown> }).datos;
    assert.equal(datos.cupo_pasajeros, 2);
    const r = repo.reservas.get('res-1')!;
    assert.equal(r.total_usd, '200.00');
    assert.equal(r.subtotal_usd, '200.00');
    assert.ok(r.desglose);
  });

  it('idempotente: misma clave devuelve la respuesta guardada sin retransicionar', async () => {
    const reserva = reservaDe();
    const { idem, sm, uc } = armar(reserva);
    idem.store.set('confirmar_resumen|res-1|k-1', { total_usd: '200.00', expira_en: null, version: 9 });

    const res = await uc.ejecutar('tok', bodyOk(), 'k-1');

    assert.equal(res.version, 9);
    assert.equal(sm.transiciones.length, 0);
  });

  it('acompañante agregado después de «Tu grupo» sin datos → VALIDACION con su ref', async () => {
    const reserva = reservaDe();
    const ctx = ctxDe(reserva, {
      pasajeros: [
        pasajero({ es_titular: true, ref_cliente: 'ref-a' }),
        pasajero({
          ref_cliente: 'ref-nuevo',
          nombre: '',
          fecha_nacimiento_enc: null,
          documento_enc: null,
          documento_imagen_id: null,
        }),
      ],
    });
    const { sm, uc } = armar(reserva, ctx);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ version: 4 })),
      (e) =>
        e instanceof DomainError &&
        e.codigo === 'VALIDACION' &&
        (e.detalles ?? []).every((d) => d.pasajero_ref === 'ref-nuevo') &&
        (e.detalles ?? []).some((d) => d.campo === 'documento_imagen'),
    );
    assert.equal(sm.transiciones.length, 0);
  });

  it('sin aceptar la política → VALIDACION', async () => {
    const { sm, uc } = armar(reservaDe());

    await assert.rejects(
      uc.ejecutar('tok', { version: 4 }),
      (e) => e instanceof DomainError && e.codigo === 'VALIDACION',
    );
    assert.equal(sm.transiciones.length, 0);
  });

  it('total_visto distinto → PRECIO_CAMBIO', async () => {
    const { uc } = armar(reservaDe());

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ total_visto_usd: '150.00' })),
      (e) => e instanceof DomainError && e.codigo === 'PRECIO_CAMBIO',
    );
  });

  it('fecha no publicada → FECHA_CERRADA', async () => {
    const reserva = reservaDe();
    const ctx = ctxDe(reserva);
    ctx.fecha.estado = 'cerrada';
    const { uc } = armar(reserva, ctx);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'FECHA_CERRADA',
    );
  });

  it('cupos insuficientes → SIN_CUPO', async () => {
    const reserva = reservaDe();
    const ctx = ctxDe(reserva);
    ctx.fecha.cupos_vendidos = 9; // 10 - 9 = 1 libre < 2 pasajeros
    const { uc } = armar(reserva, ctx);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'SIN_CUPO',
    );
  });

  it('reserva cerrada → RESERVA_CERRADA', async () => {
    const reserva = reservaDe({ estado: 'cancelada' });
    const { uc } = armar(reserva);

    await assert.rejects(
      uc.ejecutar('tok', bodyOk()),
      (e) => e instanceof DomainError && e.codigo === 'RESERVA_CERRADA',
    );
  });

  it('versión desactualizada → VERSION_DESACTUALIZADA', async () => {
    const { uc } = armar(reservaDe({ version: 9 }));

    await assert.rejects(
      uc.ejecutar('tok', bodyOk({ version: 4 })),
      (e) => e instanceof DomainError && e.codigo === 'VERSION_DESACTUALIZADA',
    );
  });
});
