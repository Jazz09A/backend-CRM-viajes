import { DataSource } from 'typeorm';
import { existsSync, readFileSync } from 'fs';
import { loadConfig } from '../config/configuration';

// El script corre fuera de Nest: cargar .env para que las claves de
// cifrado (DATA_ENCRYPTION_KEY, etc.) coincidan con las del servidor.
if (existsSync('.env')) {
  for (const linea of readFileSync('.env', 'utf8').split('\n')) {
    const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !linea.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}
import { crearDataSource } from './data-source';
import { TODAS_ENTIDADES, PuntoSalida } from './entities';
import { Usuario } from './entities/auth.entities';
import { Configuracion } from './entities/config.entities';
import { hashPassword, sha256Hex } from '../common/crypto.util';
import { ejecutarSeedDemo } from './seed-demo';
import { CONFIG_POR_DEFECTO } from '../modules/configuracion/constantes';

/** Puntos de salida globales con los que arranca toda instalación. */
export const PUNTOS_SALIDA_INICIALES = [
  // Guatire tiene un solo punto: se elige la ciudad y el punto va incluido
  // (no es elegible directamente, igual que los puntos de Caracas).
  { clave: 'guatire', nombre: 'Kiosco blanco (al lado de La Colmena)', ciudad: 'Guatire', hora: '06:00', referencia: 'Al lado de La Colmena.', seleccionable: false, orden: 0 },
  { clave: 'guarenas', nombre: 'Guarenas', ciudad: 'Guarenas', hora: '06:30', referencia: 'Punto de encuentro en el centro de Guarenas.', seleccionable: true, orden: 1 },
  // En Caracas el punto no lo elige el cliente: se confirma por WhatsApp.
  { clave: 'caracas', nombre: 'Caracas', ciudad: 'Caracas', hora: '07:00', referencia: 'Punto de encuentro en Caracas.', seleccionable: false, orden: 2 },
];

export async function ejecutarSeed(ds: DataSource): Promise<void> {
  const repoConfig = ds.getRepository(Configuracion);
  const repoUsuario = ds.getRepository(Usuario);
  const repoPuntos = ds.getRepository(PuntoSalida);

  for (const [clave, valor] of Object.entries(CONFIG_POR_DEFECTO)) {
    const existe = await repoConfig.findOne({ where: { clave } });
    if (!existe) {
      await repoConfig.save(repoConfig.create({ clave, valor, actualizado_en: new Date() }));
    }
  }

  // Puntos de salida globales: se crean si no existen; nunca se pisan los
  // que la agencia ya creó o editó desde el panel.
  for (const punto of PUNTOS_SALIDA_INICIALES) {
    const existe = await repoPuntos.findOne({ where: { clave: punto.clave } });
    if (!existe) {
      await repoPuntos.save(repoPuntos.create({ ...punto, activo: true }));
    }
  }

  // El administrador NO se crea por defecto: la primera vez se hace por el
  // onboarding (`POST /setup/iniciar`), que además personaliza la agencia.
  // Semilla explícita sólo para desarrollo/pruebas, y nunca en producción
  // (evita credenciales conocidas en una instalación real).
  const correoAdmin = process.env.SEED_ADMIN_CORREO?.toLowerCase();
  const passwordAdmin = process.env.SEED_ADMIN_PASSWORD;
  if (process.env.NODE_ENV !== 'production' && correoAdmin && passwordAdmin) {
    const admin = await repoUsuario.findOne({ where: { correo: correoAdmin } });
    if (!admin) {
      await repoUsuario.save(
        repoUsuario.create({
          nombre: 'Super Administrador',
          correo: correoAdmin,
          password_hash: hashPassword(passwordAdmin),
          roles: ['superadmin'],
          activo: true,
        }),
      );
      // eslint-disable-next-line no-console
      console.log(`Usuario admin creado: ${correoAdmin} (sólo desarrollo)`);
    }
  }
}

/** Permite correr `pnpm seed` de forma independiente. */
async function main() {
  const config = loadConfig();
  const ds = crearDataSource(config);
  await ds.initialize();
  if (config.dbDriver === 'sqlite') await ds.synchronize();
  await ejecutarSeed(ds);
  if (config.nodeEnv !== 'production' && process.env.SEED_DEMO !== 'false') {
    await ejecutarSeedDemo(ds);
  }
  await ds.destroy();
  // eslint-disable-next-line no-console
  console.log('Seed completado');
}

if (require.main === module) {
  void main();
}

export { TODAS_ENTIDADES, sha256Hex };
