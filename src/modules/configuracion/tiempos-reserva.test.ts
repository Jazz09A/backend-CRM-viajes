import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  normalizarWhatsapp,
  validarTiemposReserva,
} from './tiempos-reserva';

const validos = {
  minutos_inactividad: 30,
  hold_horas: 24,
  enlace_vigencia_horas: 72,
};

describe('tiempos de reserva', () => {
  it('acepta una combinación coherente', () => {
    assert.doesNotThrow(() => validarTiemposReserva(validos));
  });

  it('rechaza un enlace que no dura más que el hold', () => {
    assert.throws(
      () => validarTiemposReserva({ ...validos, enlace_vigencia_horas: 24 }),
      (err: unknown) => (err as { codigo?: string }).codigo === 'VALIDACION',
    );
  });

  it('rechaza un enlace más corto que la ventana de inactividad', () => {
    assert.throws(
      () =>
        validarTiemposReserva({
          minutos_inactividad: 180,
          hold_horas: 1,
          enlace_vigencia_horas: 2,
        }),
      (err: unknown) => (err as { codigo?: string }).codigo === 'VALIDACION',
    );
  });

  it('rechaza valores fuera de rango', () => {
    assert.throws(
      () => validarTiemposReserva({ ...validos, minutos_inactividad: 0 }),
      (err: unknown) => (err as { codigo?: string }).codigo === 'VALIDACION',
    );
    assert.throws(
      () => validarTiemposReserva({ ...validos, hold_horas: 100 }),
      (err: unknown) => (err as { codigo?: string }).codigo === 'VALIDACION',
    );
  });

  it('normaliza el WhatsApp con código de país', () => {
    assert.equal(normalizarWhatsapp('+58 414-1563709'), '+584141563709');
    assert.equal(normalizarWhatsapp('584141563709'), '+584141563709');
  });

  it('rechaza un WhatsApp demasiado corto', () => {
    assert.throws(
      () => normalizarWhatsapp('123'),
      (err: unknown) => (err as { codigo?: string }).codigo === 'VALIDACION',
    );
  });
});
