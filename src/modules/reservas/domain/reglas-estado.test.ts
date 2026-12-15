import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  REGLAS_ESTADO,
  esEvento,
  estadoDestino,
  puedeTransicionar,
  type EventoReserva,
} from './reglas-estado';
import type { EstadoReserva } from './tipos';

const EVENTOS: EventoReserva[] = [
  'iniciar_registro',
  'guardar_paso',
  'confirmar_resumen',
  'reabrir_edicion',
  'firmar',
  'cancelar',
  'expirar',
  'reactivar',
  'completar',
  'confirmar_pago',
];

const ESTADOS: EstadoReserva[] = [
  'enlace_creado',
  'en_registro',
  'pendiente_firma',
  'pendiente_pago',
  'pago_en_verificacion',
  'confirmada',
  'completada',
  'cancelada',
  'expirada',
];

describe('reglas-estado — tabla de transiciones', () => {
  it('define exactamente los 10 eventos del contrato', () => {
    assert.deepEqual(Object.keys(REGLAS_ESTADO).sort(), [...EVENTOS].sort());
  });

  it('destinos esperados por evento', () => {
    const esperados: Record<EventoReserva, EstadoReserva> = {
      iniciar_registro: 'en_registro',
      guardar_paso: 'en_registro',
      confirmar_resumen: 'pendiente_firma',
      reabrir_edicion: 'en_registro',
      firmar: 'confirmada',
      confirmar_pago: 'confirmada',
      cancelar: 'cancelada',
      expirar: 'expirada',
      reactivar: 'enlace_creado',
      completar: 'completada',
    };
    for (const e of EVENTOS) assert.equal(estadoDestino(e), esperados[e]);
  });

  it('cada transición permitida coincide con la tabla; el resto se rechaza', () => {
    for (const evento of EVENTOS) {
      const permitidos = new Set(REGLAS_ESTADO[evento].desde);
      for (const estado of ESTADOS) {
        assert.equal(
          puedeTransicionar(estado, evento),
          permitidos.has(estado),
          `${evento} desde ${estado}`,
        );
      }
    }
  });

  it('iniciar_registro sólo desde enlace_creado', () => {
    assert.ok(puedeTransicionar('enlace_creado', 'iniciar_registro'));
    assert.ok(!puedeTransicionar('en_registro', 'iniciar_registro'));
    assert.ok(!puedeTransicionar('expirada', 'iniciar_registro'));
  });

  it('reactivar sólo desde expirada', () => {
    for (const estado of ESTADOS) {
      assert.equal(puedeTransicionar(estado, 'reactivar'), estado === 'expirada');
    }
  });

  it('cancelar no es posible desde estados cerrados', () => {
    for (const estado of ['cancelada', 'expirada', 'completada', 'pago_en_verificacion'] as const) {
      assert.ok(!puedeTransicionar(estado, 'cancelar'));
    }
  });

  it('expirar no aplica a estados cerrados', () => {
    for (const estado of ['confirmada', 'completada', 'cancelada', 'expirada'] as const) {
      assert.ok(!puedeTransicionar(estado, 'expirar'));
    }
  });

  it('completar y firmar/confirmar_pago son exclusivos', () => {
    assert.ok(puedeTransicionar('confirmada', 'completar'));
    assert.ok(!puedeTransicionar('completada', 'completar'));
    assert.ok(puedeTransicionar('pendiente_firma', 'firmar'));
    assert.ok(!puedeTransicionar('pendiente_pago', 'firmar'));
    assert.ok(puedeTransicionar('pendiente_pago', 'confirmar_pago'));
    assert.ok(!puedeTransicionar('pendiente_firma', 'confirmar_pago'));
  });

  it('esEvento valida strings arbitrarios', () => {
    for (const e of EVENTOS) assert.ok(esEvento(e));
    assert.ok(!esEvento('borrar'));
    assert.ok(!esEvento(''));
    assert.ok(!esEvento('INICIAR_REGISTRO'));
  });
});
