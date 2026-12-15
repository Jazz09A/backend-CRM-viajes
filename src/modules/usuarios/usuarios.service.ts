import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { Usuario } from '../../database/entities';
import { DomainError } from '../../common/errors';
import { hashPassword } from '../../common/crypto.util';
import { ActualizarUsuarioDto, CrearUsuarioDto } from './usuarios.dto';
import { NIVEL_ROL, Rol, nivelMaximo } from '../../common/decorators/roles.decorator';
import type { AppConfig } from '../../config/configuration';

const ROLES_VALIDOS: Rol[] = ['superadmin', 'administrador', 'operador', 'validador', 'guia'];

export interface ActorUsuario {
  id: string;
  roles: Rol[];
}

const ALFABETO_TEMPORAL = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Contraseña temporal dictable: esc-xxxx-xxxx (se cambia en el primer login). */
function passwordTemporal(): string {
  const grupo = () =>
    Array.from({ length: 4 }, () => ALFABETO_TEMPORAL[randomInt(ALFABETO_TEMPORAL.length)]).join('');
  return `esc-${grupo()}-${grupo()}`;
}

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

@Injectable()
export class UsuariosService {
  constructor(
    @InjectRepository(Usuario) private readonly repo: Repository<Usuario>,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async listar() {
    const usuarios = await this.repo.find({ order: { creado_en: 'ASC' } });
    return usuarios.map((u) => this.usuarioPublico(u));
  }

  async crear(dto: CrearUsuarioDto, actor: ActorUsuario) {
    this.validarRoles(dto.roles);
    this.validarAsignacion(dto.roles, actor, 'asignar roles superiores al tuyo');

    const password = passwordTemporal();
    const correo = await this.generarCorreoCorporativo(dto.nombre, dto.apellido);
    const nombreCompleto = [dto.nombre.trim(), dto.apellido?.trim()].filter(Boolean).join(' ');
    const usuario = this.repo.create({
      nombre: nombreCompleto,
      correo,
      roles: dto.roles,
      password_hash: hashPassword(password),
      debe_cambiar_password: true,
      activo: true,
    });
    const guardado = await this.repo.save(usuario);
    return { ...this.usuarioPublico(guardado), password_temporal: password };
  }

  async actualizar(id: string, dto: ActualizarUsuarioDto, actor: ActorUsuario) {
    const usuario = await this.repo.findOne({ where: { id } });
    if (!usuario) throw DomainError.noEncontrado('Usuario');
    if (dto.roles) this.validarRoles(dto.roles);

    if (nivelMaximo(actor.roles) < nivelMaximo(usuario.roles)) {
      throw DomainError.sinPermiso('modificar a un usuario de rol superior');
    }
    if (dto.roles) {
      this.validarAsignacion(dto.roles, actor, 'asignar roles superiores al tuyo');
    }

    const eraUltimoSa =
      usuario.roles.includes('superadmin') &&
      !(dto.roles ?? usuario.roles).includes('superadmin');
    if (eraUltimoSa && (await this.contarSuperadmins()) <= 1) {
      throw DomainError.validacion('No se puede quitar el último superadministrador');
    }
    if (dto.activo === false && id === actor.id) {
      throw DomainError.validacion('No puedes desactivarte a ti mismo');
    }

    Object.assign(usuario, dto);
    const guardado = await this.repo.save(usuario);
    return this.usuarioPublico(guardado);
  }

  async resetPassword(id: string, actor: ActorUsuario) {
    const usuario = await this.repo.findOne({ where: { id } });
    if (!usuario) throw DomainError.noEncontrado('Usuario');

    if (nivelMaximo(actor.roles) < nivelMaximo(usuario.roles)) {
      throw DomainError.sinPermiso('regenerar la contraseña de un usuario de rol superior');
    }

    const password = passwordTemporal();
    usuario.password_hash = hashPassword(password);
    usuario.debe_cambiar_password = true;
    usuario.intentos_fallidos = 0;
    usuario.bloqueado_hasta = null;
    await this.repo.save(usuario);
    return { password_temporal: password };
  }

  private usuarioPublico(u: Usuario) {
    return {
      id: u.id,
      nombre: u.nombre,
      correo: u.correo,
      roles: u.roles,
      activo: u.activo,
      dos_fa_activo: u.dos_fa_activo,
      debe_cambiar_password: u.debe_cambiar_password,
    };
  }

  private async generarCorreoCorporativo(nombre: string, apellido?: string): Promise<string> {
    const dominio = this.config.get('correoDominio', { infer: true }) ?? 'escapatetour.app';
    const partes = [normalizar(nombre), normalizar(apellido ?? '')].filter(Boolean);
    const base =
      partes.join('.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '') ||
      `usuario${randomInt(100, 999)}`;
    let candidato = `${base}@${dominio}`;
    let sufijo = 2;
    while (await this.repo.findOne({ where: { correo: candidato } })) {
      candidato = `${base}${sufijo++}@${dominio}`;
    }
    return candidato;
  }

  private validarAsignacion(roles: Rol[], actor: ActorUsuario, accion: string) {
    const nivelActor = nivelMaximo(actor.roles);
    if (roles.some((r) => NIVEL_ROL[r] > nivelActor)) {
      throw DomainError.sinPermiso(accion);
    }
  }

  private validarRoles(roles: Rol[]) {
    if (!roles?.length || roles.some((r) => !ROLES_VALIDOS.includes(r))) {
      throw DomainError.validacion('Roles inválidos', [
        { campo: 'roles', codigo: 'INVALIDO', mensaje: `Roles válidos: ${ROLES_VALIDOS.join(', ')}` },
      ]);
    }
  }

  private async contarSuperadmins(): Promise<number> {
    const todos = await this.repo.find();
    return todos.filter((u) => u.activo && u.roles.includes('superadmin')).length;
  }
}
