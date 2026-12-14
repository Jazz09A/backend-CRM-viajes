import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HttpStatus } from '@nestjs/common';
import { ApiHttpException } from './errors-http';
import { DomainError } from './errors';

describe('ApiHttpException — forma RFC 7807', () => {
  it('expone status, codigo, tipo, mensaje y cuerpo serializable', () => {
    const error = new ApiHttpException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDACION', 'Revisa los datos', [
      { campo: 'nombre', codigo: 'VALIDACION', mensaje: 'Obligatorio' },
    ]);
    assert.equal(error.getStatus(), HttpStatus.UNPROCESSABLE_ENTITY);
    assert.equal(error.codigo, 'VALIDACION');
    assert.equal(error.tipo, 'https://agencia-viajes.local/errores/VALIDACION');

    const cuerpo = error.getResponse() as Record<string, unknown>;
    assert.equal(cuerpo['codigo'], 'VALIDACION');
    assert.equal(cuerpo['mensaje'], 'Revisa los datos');
    assert.deepEqual(cuerpo['detalles'], [
      { campo: 'nombre', codigo: 'VALIDACION', mensaje: 'Obligatorio' },
    ]);
  });

  it('detalles vacío NO aparece en el cuerpo (documentado)', () => {
    const error = new ApiHttpException(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDACION', 'Solo mensaje', []);
    const cuerpo = error.getResponse() as Record<string, unknown>;
    assert.equal('detalles' in cuerpo, false);
  });

  it('data y tipo personalizado se propagan', () => {
    const error = new ApiHttpException(
      HttpStatus.CONFLICT,
      'CUSTOM',
      'Mensaje',
      undefined,
      'https://example.com/tipo',
      { retry_after: 30 },
    );
    const cuerpo = error.getResponse() as Record<string, unknown>;
    assert.equal(cuerpo['tipo'], 'https://example.com/tipo');
    assert.deepEqual(cuerpo['data'], { retry_after: 30 });
    assert.equal(error.data?.['retry_after'], 30);
  });
});

describe('ApiHttpException.desdeDomainError — traducción en el borde', () => {
  it('el body serializado es idéntico al del DomainError original', () => {
    const dominio = DomainError.validacion('Revisa los datos', [
      { campo: 'nombre', codigo: 'VALIDACION', mensaje: 'Obligatorio' },
    ]);
    const http = ApiHttpException.desdeDomainError(dominio);
    assert.equal(http.getStatus(), 422);
    assert.equal(http.codigo, 'VALIDACION');
    const cuerpo = http.getResponse() as Record<string, unknown>;
    assert.equal(cuerpo['tipo'], 'https://agencia-viajes.local/errores/VALIDACION');
    assert.equal(cuerpo['codigo'], 'VALIDACION');
    assert.equal(cuerpo['mensaje'], 'Revisa los datos');
    assert.deepEqual(cuerpo['detalles'], [
      { campo: 'nombre', codigo: 'VALIDACION', mensaje: 'Obligatorio' },
    ]);
  });

  it('propaga data (retry_after, whatsapp) intacta', () => {
    const http = ApiHttpException.desdeDomainError(DomainError.demasiadasSolicitudes('Espera', 42));
    assert.equal(http.getStatus(), 429);
    assert.deepEqual((http.getResponse() as Record<string, unknown>)['data'], { retry_after: 42 });

    const wa = ApiHttpException.desdeDomainError(DomainError.enlaceVencido('+584121234567'));
    assert.equal(wa.getStatus(), 410);
    assert.deepEqual((wa.getResponse() as Record<string, unknown>)['data'], { whatsapp: '+584121234567' });
  });
});
