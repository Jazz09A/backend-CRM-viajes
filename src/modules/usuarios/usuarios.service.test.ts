import assert from 'node:assert/strict';
import { describe, it, before, after, beforeEach } from 'node:test';
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Usuario } from '../../database/entities';
import { AppConfig } from '../../config/configuration';
import { hashPassword, verificarPassword } from '../../common/crypto.util';
import { Rol } from '../../common/decorators/roles.decorator';
import { UsuariosService } from './usuarios.service';

/**
 * Gestión de usuarios del panel: alta con correo corporativo generado,
 * contraseña temporal con cambio obligatorio y jerarquía de roles.
 */
describe('UsuariosService', () => {
  let ds: DataSource;
  let service: UsuariosService;

  const configStub = {
    get: (clave: string) => (clave === 'correoDominio' ? 'escapatetour.app' : undefined),
  } as unknown as ConfigService<AppConfig, true>;

  const actor = (roles: Rol[]) => ({ id: 'actor-id', roles });
  const sa = actor(['superadmin']);
  const ad = actor(['administrador']);

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: [Usuario],
      synchronize: true,
    });
    await ds.initialize();
  });

  after(async () => {
    await ds.destroy();
  });

  beforeEach(async () => {
    await ds.getRepository(Usuario).clear();
    service = new UsuariosService(ds.getRepository(Usuario), configStub);
  });

  const crearUsuarioBase = async (correo: string, roles: Rol[] = ['operador']) =>
    ds.getRepository(Usuario).save(
      ds.getRepository(Usuario).create({
        nombre: correo.split('@')[0] ?? 'Base',
        correo,
        password_hash: hashPassword('base12345'),
        roles,
        activo: true,
      }),
    );

  it('crea un usuario con correo corporativo generado y contraseña temporal', async () => {
    const res = await service.crear(
      { nombre: 'María', apellido: 'González', roles: ['operador'] },
      sa,
    );

    assert.match(res.correo, /^maria\.gonzalez@escapatetour\.app$/);
    assert.equal(res.nombre, 'María González');
    assert.deepEqual(res.roles, ['operador']);
    assert.equal(res.debe_cambiar_password, true);
    assert.equal(typeof res.password_temporal, 'string');
    assert.match(res.password_temporal!, /^esc-[a-z0-9]{4}-[a-z0-9]{4}$/);
    assert.ok(!('password_hash' in res));

    const guardado = await ds.getRepository(Usuario).findOneBy({ correo: res.correo });
    assert.ok(guardado);
    assert.equal(guardado.debe_cambiar_password, true);
    assert.equal(verificarPassword(res.password_temporal!, guardado.password_hash), true);
  });

  it('añade sufijo numérico cuando el correo corporativo ya existe', async () => {
    await service.crear({ nombre: 'María', apellido: 'González', roles: ['guia'] }, sa);
    const segundo = await service.crear(
      { nombre: 'María', apellido: 'González', roles: ['guia'] },
      sa,
    );

    assert.match(segundo.correo, /^maria\.gonzalez2@escapatetour\.app$/);
  });

  it('rechaza roles inválidos y no crea nada', async () => {
    await assert.rejects(
      () => service.crear({ nombre: 'Ana', apellido: 'Pérez', roles: ['root' as Rol] }, sa),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'VALIDACION');
        return true;
      },
    );
    assert.equal(await ds.getRepository(Usuario).count(), 0);
  });

  it('un administrador no puede asignar un rol superior al suyo', async () => {
    await assert.rejects(
      () => service.crear({ nombre: 'Ana', apellido: 'Pérez', roles: ['superadmin'] }, ad),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'SIN_PERMISO');
        return true;
      },
    );
  });

  it('un administrador sí puede crear usuarios de rol inferior', async () => {
    const res = await service.crear({ nombre: 'Ana', apellido: 'Pérez', roles: ['operador'] }, ad);
    assert.deepEqual(res.roles, ['operador']);
  });

  it('un rol inferior no puede modificar a un superior', async () => {
    const jefe = await crearUsuarioBase('jefe@escapatetour.app', ['superadmin']);
    await assert.rejects(
      () => service.actualizar(jefe.id, { activo: false }, ad),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'SIN_PERMISO');
        return true;
      },
    );
  });

  it('un administrador no puede asignar un rol superior al editar', async () => {
    const operador = await crearUsuarioBase('op@escapatetour.app', ['operador']);
    await assert.rejects(
      () => service.actualizar(operador.id, { roles: ['superadmin'] }, ad),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'SIN_PERMISO');
        return true;
      },
    );
  });

  it('un administrador sí puede editar usuarios de nivel inferior', async () => {
    const operador = await crearUsuarioBase('op2@escapatetour.app', ['operador']);
    const res = await service.actualizar(operador.id, { roles: ['validador'], activo: true }, ad);
    assert.deepEqual(res.roles, ['validador']);
  });

  it('un superadmin puede editar a cualquier usuario', async () => {
    const admin = await crearUsuarioBase('admin@escapatetour.app', ['administrador']);
    const res = await service.actualizar(admin.id, { roles: ['operador'] }, sa);
    assert.deepEqual(res.roles, ['operador']);
  });

  it('no permite quitar el último superadministrador', async () => {
    const jefe = await crearUsuarioBase('ultimo-sa@escapatetour.app', ['superadmin']);
    await assert.rejects(
      () => service.actualizar(jefe.id, { roles: ['operador'] }, sa),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'VALIDACION');
        return true;
      },
    );
  });

  it('no permite desactivarse a uno mismo', async () => {
    const yo = await crearUsuarioBase('yo@escapatetour.app', ['administrador']);
    await assert.rejects(
      () => service.actualizar(yo.id, { activo: false }, { id: yo.id, roles: ['administrador'] }),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'VALIDACION');
        return true;
      },
    );
  });

  it('regenera la contraseña con cambio obligatorio y desbloquea la cuenta', async () => {
    const usuario = await crearUsuarioBase('perdida@escapatetour.app', ['operador']);
    usuario.intentos_fallidos = 5;
    usuario.bloqueado_hasta = new Date(Date.now() + 60_000);
    usuario.debe_cambiar_password = false;
    await ds.getRepository(Usuario).save(usuario);

    const res = await service.resetPassword(usuario.id, sa);

    assert.match(res.password_temporal, /^esc-[a-z0-9]{4}-[a-z0-9]{4}$/);
    const guardado = await ds.getRepository(Usuario).findOneBy({ id: usuario.id });
    assert.equal(guardado!.debe_cambiar_password, true);
    assert.equal(guardado!.intentos_fallidos, 0);
    assert.equal(guardado!.bloqueado_hasta, null);
    assert.equal(verificarPassword(res.password_temporal, guardado!.password_hash), true);
  });

  it('un administrador no puede regenerar la contraseña de un superadmin', async () => {
    const jefe = await crearUsuarioBase('jefe2@escapatetour.app', ['superadmin']);
    await assert.rejects(
      () => service.resetPassword(jefe.id, ad),
      (error: { codigo?: string }) => {
        assert.equal(error.codigo, 'SIN_PERMISO');
        return true;
      },
    );
  });

  it('listar no expone el hash de la contraseña', async () => {
    await service.crear({ nombre: 'Ana', apellido: 'Pérez', roles: ['guia'] }, sa);
    const lista = await service.listar();
    assert.equal(lista.length, 1);
    assert.ok(!('password_hash' in lista[0]!));
    assert.ok(!('totp_secret_enc' in lista[0]!));
    assert.equal(lista[0]!.debe_cambiar_password, true);
  });
});
