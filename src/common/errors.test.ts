import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DomainError } from './errors';

describe('DomainError — pureza (ADR-002)', () => {
  it('errors.ts no importa NestJS ni TypeORM: es código de dominio', () => {
    const fuente = readFileSync(join(__dirname, 'errors.ts'), 'utf8');
    assert.equal(/@nestjs|typeorm|HttpException|HttpStatus/.test(fuente), false);
  });

  it('es un Error estándar con status, codigo, tipo, detalles y data', () => {
    const e = new DomainError(422, 'VALIDACION', 'Revisa los datos', [
      { campo: 'nombre', codigo: 'VALIDACION', mensaje: 'Obligatorio' },
    ]);
    assert.ok(e instanceof Error);
    assert.equal(e.status, 422);
    assert.equal(e.codigo, 'VALIDACION');
    assert.equal(e.message, 'Revisa los datos');
    assert.equal(e.tipo, 'https://agencia-viajes.local/errores/VALIDACION');
    assert.deepEqual(e.detalles, [{ campo: 'nombre', codigo: 'VALIDACION', mensaje: 'Obligatorio' }]);
  });
});

describe('DomainError — factories', () => {
  const casos: [() => DomainError, number, string][] = [
    [() => DomainError.noAutenticado(), 401, 'NO_AUTENTICADO'],
    [() => DomainError.sinPermiso(), 403, 'SIN_PERMISO'],
    [() => DomainError.sinPermiso('editar tours'), 403, 'SIN_PERMISO'],
    [() => DomainError.noEncontrado(), 404, 'NO_ENCONTRADO'],
    [() => DomainError.noEncontrado('La reserva'), 404, 'NO_ENCONTRADO'],
    [() => DomainError.transicionInvalida('No se puede'), 409, 'TRANSICION_INVALIDA'],
    [() => DomainError.versionDesactualizada(), 409, 'VERSION_DESACTUALIZADA'],
    [() => DomainError.setupYaCompletado(), 409, 'SETUP_YA_COMPLETADO'],
    [() => DomainError.demasiadasSolicitudes(), 429, 'DEMASIADAS_SOLICITUDES'],
    [() => DomainError.enlaceInvalido(), 404, 'ENLACE_INVALIDO'],
    [() => DomainError.enlaceVencido(), 410, 'ENLACE_VENCIDO'],
    [() => DomainError.enlaceVencido('+584121234567'), 410, 'ENLACE_VENCIDO'],
    [() => DomainError.reservaExpirada(), 410, 'RESERVA_EXPIRADA'],
    [() => DomainError.reservaExpirada('+584121234567'), 410, 'RESERVA_EXPIRADA'],
    [() => DomainError.validacion('msg'), 422, 'VALIDACION'],
  ];

  for (const [factory, status, codigo] of casos) {
    it(`${codigo} → status ${status}`, () => {
      const error = factory();
      assert.equal(error.status, status);
      assert.equal(error.codigo, codigo);
      assert.ok(error.message, codigo);
    });
  }

  it('los mensajes con parámetros los interpolan', () => {
    assert.match(DomainError.noEncontrado('La reserva').message, /La reserva no encontrado/);
    assert.match(DomainError.sinPermiso('editar tours').message, /editar tours/);
    assert.match(DomainError.enlaceVencido('+584121234567').message, /\+584121234567/);
    assert.match(DomainError.noAutenticado('Custom').message, /Custom/);
  });

  it('demasiadasSolicitudes lleva retry_after en data sólo si se indica', () => {
    assert.equal(DomainError.demasiadasSolicitudes().data, undefined);
    assert.equal(DomainError.demasiadasSolicitudes('Espera', 42).data?.['retry_after'], 42);
  });
});
