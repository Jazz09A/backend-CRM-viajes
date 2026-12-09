import { SetMetadata } from '@nestjs/common';

export type Rol = 'superadmin' | 'administrador' | 'operador' | 'validador' | 'guia';
export const ROLES_KEY = 'roles';
export const Roles = (...roles: Rol[]) => SetMetadata(ROLES_KEY, roles);
export const Public = () => SetMetadata('esPublico', true);

/** Jerarquía: un rol solo puede gestionar usuarios de nivel igual o inferior. */
export const NIVEL_ROL: Record<Rol, number> = {
  superadmin: 4,
  administrador: 3,
  operador: 2,
  validador: 1,
  guia: 0,
};

export function nivelMaximo(roles: Rol[]): number {
  return roles.reduce((max, r) => Math.max(max, NIVEL_ROL[r] ?? -1), -1);
}
