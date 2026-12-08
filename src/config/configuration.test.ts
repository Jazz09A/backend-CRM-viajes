import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { loadConfig } from './configuration';

const CLAVES = ['NODE_ENV', 'CORREO_HABILITADO'] as const;
const originales = new Map<string, string | undefined>();

function prepararEnv(nodeEnv: string, correo?: string) {
  for (const clave of CLAVES) originales.set(clave, process.env[clave]);
  process.env.NODE_ENV = nodeEnv;
  if (correo === undefined) delete process.env.CORREO_HABILITADO;
  else process.env.CORREO_HABILITADO = correo;
}

afterEach(() => {
  for (const clave of CLAVES) {
    const valor = originales.get(clave);
    if (valor === undefined) delete process.env[clave];
    else process.env[clave] = valor;
    originales.delete(clave);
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
