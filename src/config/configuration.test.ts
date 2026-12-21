import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { loadConfig } from './configuration';

const CLAVES = [
  'NODE_ENV',
  'CORREO_HABILITADO',
  'PUBLIC_API_URL',
  'CA_UC_RESERVAS_CREAR',
] as const;
const originales = new Map(CLAVES.map((clave) => [clave, process.env[clave]]));

function prepararEnv(nodeEnv: string, correo?: string) {
  process.env.NODE_ENV = nodeEnv;
  if (correo === undefined) delete process.env.CORREO_HABILITADO;
  else process.env.CORREO_HABILITADO = correo;
}

afterEach(() => {
  for (const clave of CLAVES) {
    const valor = originales.get(clave);
    if (valor === undefined) delete process.env[clave];
    else process.env[clave] = valor;
  }
});

describe('loadConfig · CORREO_HABILITADO', () => {
  it('está activo por defecto fuera de producción', () => {
    prepararEnv('development');
    assert.equal(loadConfig().correoHabilitado, true);
  });

  it('está desactivado por defecto en producción', () => {
    prepararEnv('production');
    assert.equal(loadConfig().correoHabilitado, false);
  });

  it('permite activar correo en producción con la variable explícita', () => {
    prepararEnv('production', 'true');
    assert.equal(loadConfig().correoHabilitado, true);
  });

  it('permite desactivar correo fuera de producción', () => {
    prepararEnv('development', 'FALSE');
    assert.equal(loadConfig().correoHabilitado, false);
  });

  it('rechaza valores que no sean true ni false', () => {
    prepararEnv('development', 'quizá');
    assert.throws(() => loadConfig(), /CORREO_HABILITADO inválido/);
  });
});

describe('loadConfig · caFlags', () => {
  it('sin variables CA_* devuelve un mapa vacío (camino legacy)', () => {
    delete process.env.CA_UC_RESERVAS_CREAR;
    assert.equal(loadConfig().caFlags.UC_RESERVAS_CREAR, undefined);
  });

  it('activa el flag con valor 1', () => {
    process.env.CA_UC_RESERVAS_CREAR = '1';
    assert.equal(loadConfig().caFlags.UC_RESERVAS_CREAR, true);
  });

  it('activa el flag con valor true', () => {
    process.env.CA_UC_RESERVAS_CREAR = 'TRUE';
    assert.equal(loadConfig().caFlags.UC_RESERVAS_CREAR, true);
  });

  it('no activa el flag con otros valores', () => {
    process.env.CA_UC_RESERVAS_CREAR = '0';
    assert.equal(loadConfig().caFlags.UC_RESERVAS_CREAR, undefined);
  });
});

describe('loadConfig · PUBLIC_API_URL', () => {
  it('mantiene la URL raíz del API', () => {
    process.env.PUBLIC_API_URL = 'https://api.example.com/';
    assert.equal(loadConfig().publicApiUrl, 'https://api.example.com');
  });

  it('quita un sufijo histórico /api/v1 para evitar duplicarlo al firmar enlaces', () => {
    process.env.PUBLIC_API_URL = 'https://api.example.com/api/v1/';
    assert.equal(loadConfig().publicApiUrl, 'https://api.example.com');
  });
});
