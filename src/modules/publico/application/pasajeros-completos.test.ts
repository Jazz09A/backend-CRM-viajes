import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { EnlaceReserva, Pasajero, Reserva } from '../../../database/entities';
import { cifrarTexto } from '../../../common/datos-sensibles';
import { validarPasajerosCompletos } from './contexto-helpers';
import type { ContextoFlujo } from './contexto';

/**
 * `validarPasajerosCompletos`: la regla de negocio de que todo pasajero
 * registrado debe tener nombre, fecha de nacimiento y foto del documento
 * (más el número de documento de adultos y menores según `documento_menores`)
 * corre en todas las compuertas del flujo, no sólo al completar «Tu grupo».
 */

const pasajero = (parcial: Partial<Pasajero> = {}): Pasajero =>
  ({
    id: `p-${Math.random().toString(36).slice(2, 8)}`,
    reserva_id: 'res-1',
    ref_cliente: 'ref-a',
    nombre: 'Ana Pérez',
    tipo_doc: 'V',
    categoria: 'adulto',
    documento_enc: cifrarTexto('12345678'),
    fecha_nacimiento_enc: cifrarTexto('1990-01-01'),
    documento_imagen_id: 'arc-doc',
    respuestas: {},
    ...parcial,
  }) as Pasajero;

const ctxDe = (pasajeros: Pasajero[], config: Record<string, unknown> = {}): ContextoFlujo =>
  ({
    enlace: { id: 'enl-1', reserva_id: 'res-1' } as EnlaceReserva,
    reserva: { id: 'res-1', estado: 'en_registro' } as Reserva,
    pasajeros,
    fecha: { id: 'ft-1', fecha_salida: '2027-06-20' },
    tour: { id: 't-1' },
    formVersion: null,
    tarifas: [],
    cupos: [],
    puntos: [],
    puntosTour: [],
    firma: null,
    voucher: null,
    pagos: [],
    ajustes: [],
    lineas: [],
    config: new Map<string, unknown>(Object.entries(config)),
    politica: null,
    tasa: null,
  }) as unknown as ContextoFlujo;

describe('validarPasajerosCompletos', () => {
  it('pasajero completo no genera detalles', () => {
    assert.deepEqual(validarPasajerosCompletos(ctxDe([pasajero()])), []);
  });

  it('sin pasajeros no genera detalles', () => {
    assert.deepEqual(validarPasajerosCompletos(ctxDe([])), []);
  });

  it('pasajero vacío reporta nombre, foto y fecha', () => {
    const detalles = validarPasajerosCompletos(
      ctxDe([
        pasajero({
          ref_cliente: 'ref-nuevo',
          nombre: '',
          fecha_nacimiento_enc: null,
          documento_enc: null,
          documento_imagen_id: null,
        }),
      ]),
    );
    const campos = detalles.map((d) => `${d.campo}@${d.pasajero_ref}`);
    assert.deepEqual(campos, [
      'nombre@ref-nuevo',
      'documento_imagen@ref-nuevo',
      'fecha_nacimiento@ref-nuevo',
    ]);
  });

  it('adulto sin número de documento lo reporta', () => {
    const detalles = validarPasajerosCompletos(ctxDe([pasajero({ documento_enc: null })]));
    assert.deepEqual(detalles.map((d) => d.campo), ['documento']);
  });

  it('menor con documento_menores=opcional no exige número pero sí foto', () => {
    const menor = pasajero({
      ref_cliente: 'ref-menor',
      fecha_nacimiento_enc: cifrarTexto('2020-05-01'),
      documento_enc: null,
      documento_imagen_id: null,
    });
    const detalles = validarPasajerosCompletos(ctxDe([menor], { documento_menores: 'opcional' }));
    assert.deepEqual(detalles.map((d) => d.campo), ['documento_imagen']);
  });

  it('menor con documento_menores=obligatorio exige también el número', () => {
    const menor = pasajero({
      fecha_nacimiento_enc: cifrarTexto('2020-05-01'),
      documento_enc: null,
    });
    const detalles = validarPasajerosCompletos(ctxDe([menor], { documento_menores: 'obligatorio' }));
    assert.deepEqual(detalles.map((d) => d.campo), ['documento']);
  });

  it('un solo pasajero incompleto no oculta los errores de otro', () => {
    const detalles = validarPasajerosCompletos(
      ctxDe([pasajero(), pasajero({ ref_cliente: 'ref-b', nombre: '', documento_imagen_id: null })]),
    );
    assert.ok(detalles.every((d) => d.pasajero_ref === 'ref-b'));
    assert.deepEqual(detalles.map((d) => d.campo), ['nombre', 'documento_imagen']);
  });
});
