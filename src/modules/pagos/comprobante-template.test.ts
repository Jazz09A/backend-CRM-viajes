import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ComprobanteData,
  generarHtmlComprobante,
} from './comprobante-template';

const DATOS: ComprobanteData = {
  agencia: {
    nombre: 'Escapate Tours',
    telefono: '0414-156-3709',
    ubicacion: 'Caracas — Sabana Grande',
    rif: 'J-503198427',
  },
  logoDataUrl: 'data:image/png;base64,LOGO',
  firmaEmpresaDataUrl: 'data:image/png;base64,FIRMA',
  numero: 'REC-VJ-2026-00012-02',
  estado: 'abono',
  emitidoEn: '01/12/2026',
  reservaCodigo: 'VJ-2026-00012',
  titular: 'María Pérez',
  tourNombre: 'Morrocoy · Cayo Sombrero',
  fechaSalida: '20/12/2026',
  horaSalida: '06:00',
  fechaPago: '01/12/2026',
  metodo: 'Transferencia bancaria',
  referencia: 'REF-123',
  nota: '',
  moneda: 'VES',
  monto: '5000.00',
  tasa: '100.00',
  montoUsd: '50.00',
  abonoNumero: 2,
  totalUsd: '200.00',
  pagadoUsd: '100.00',
  saldoUsd: '100.00',
};

describe('generarHtmlComprobante', () => {
  it('incluye los datos del pago y el estado de la reserva', () => {
    const html = generarHtmlComprobante(DATOS);

    assert.match(html, /Escapate Tours/);
    assert.match(html, /REC-VJ-2026-00012-02/);
    assert.match(html, /María Pérez/);
    assert.match(html, /Morrocoy/);
    assert.match(html, /VES 5000\.00/);
    assert.match(html, /Equivale a USD 50\.00/);
    assert.match(html, /Bs 100\.00 por USD/);
    assert.match(html, /Abono parcial/);
    assert.match(html, /USD 200\.00/);
    assert.match(html, /USD 100\.00/);
  });

  it('cambia el badge y el mensaje según el estado', () => {
    const final = generarHtmlComprobante({ ...DATOS, estado: 'final', saldoUsd: '0.00', pagadoUsd: '200.00' });
    assert.match(final, /badge-final/);
    assert.match(final, /reserva queda liquidada/);

    const acuse = generarHtmlComprobante({ ...DATOS, estado: 'acuse' });
    assert.match(acuse, /badge-acuse/);
    assert.match(acuse, /pendiente de confirmar/i);
  });

  it('escapa los textos que vienen de la base', () => {
    const html = generarHtmlComprobante({
      ...DATOS,
      titular: '<script>alert("x")</script>',
      nota: 'Pago <b>parcial</b>',
    });
    assert.ok(!html.includes('<script>alert'));
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /&lt;b&gt;parcial/);
  });
});
