import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Sesion, Usuario, UsuarioRecoveryCode } from '../../database/entities';
import { AppConfig } from '../../config/configuration';
import { hashPassword, verificarPassword } from '../../common/crypto.util';
import { AuthService } from './auth.service';

/**
 * Cambio de contraseña del panel: verifica la actual, limpia la marca de
 * contraseña temporal y el login reporta `debe_cambiar_password`.
 */
describe('AuthService (cambio de contraseña)', () => {
  let ds: DataSource;
  let service: AuthService;

  const configStub = {
    get: (clave: string) => (clave === 'jwtRefreshTtlDays' ? 30 : undefined),
  } as unknown as ConfigService<AppConfig, true>;
  const jwtStub = {
    signAsync: async () => 'access-token-falso',
  } as unknown as JwtService;

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [Usuario, Sesion, UsuarioRecoveryCode],
      synchronize: true,
    });
    await ds.initialize();
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    await ds.getRepository(Usuario).clear();
    await ds.getRepository(Sesion).clear();
    await ds.getRepository(UsuarioRecoveryCode).clear();
    service = new AuthService(
      ds.getRepository(Usuario),
      ds.getRepository(Sesion),
      ds.getRepository(UsuarioRecoveryCode),
      jwtStub,
      configStub,
    );
  });

  const crearUsuario = async (debeCambiar = false) =>
    ds.getRepository(Usuario).save(
      ds.getRepository(Usuario).create({
        nombre: 'Usuario Prueba',
        correo: 'prueba@escapatetour.app',
        password_hash: hashPassword('temporal123'),
        roles: ['operador'],
        activo: true,
        debe_cambiar_password: debeCambiar,
      }),
    );

  it('cambia la contraseña con la actual correcta y limpia la marca', async () => {
    const usuario = await crearUsuario(true);
    const res = await service.cambiarPassword(usuario.id, { actual: 'temporal123', nueva: 'nueva-clave-456' });

    assert.deepEqual(res, { ok: true });
    const guardado = await ds.getRepository(Usuario).findOneBy({ id: usuario.id });
    assert.equal(guardado!.debe_cambiar_password, false);
    assert.equal(verificarPassword('nueva-clave-456', guardado!.password_hash), true);
    assert.equal(verificarPassword('temporal123', guardado!.password_hash), false);
  });

  it('rechaza si la contraseña actual es incorrecta', async () => {
    const usuario = await crearUsuario(true);
    await assert.rejects(
      () => service.cambiarPassword(usuario.id, { actual: 'mala-clave', nueva: 'nueva-clave-456' }),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'VALIDACION');
        return true;
      },
    );
    const guardado = await ds.getRepository(Usuario).findOneBy({ id: usuario.id });
    assert.equal(guardado!.debe_cambiar_password, true);
  });

  it('el login reporta debe_cambiar_password mientras no se haya cambiado', async () => {
    await crearUsuario(true);
    const res = await service.login({ correo: 'prueba@escapatetour.app', password: 'temporal123' });
    assert.equal(res.usuario.debe_cambiar_password, true);
  });

  it('el login no reporta la marca una vez cambiada la contraseña', async () => {
    const usuario = await crearUsuario(true);
    await service.cambiarPassword(usuario.id, { actual: 'temporal123', nueva: 'nueva-clave-456' });
    const res = await service.login({ correo: 'prueba@escapatetour.app', password: 'nueva-clave-456' });
    assert.equal(res.usuario.debe_cambiar_password, false);
  });
});
