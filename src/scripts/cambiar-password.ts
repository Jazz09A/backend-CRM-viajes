import Database from 'better-sqlite3';
import { Client } from 'pg';
import { hashPassword } from '../common/crypto.util';

/**
 * Cambia el password_hash de un usuario sin levantar la API.
 *
 * Uso:
 *   pnpm cambiar:password <correo> <nueva-password> [database-url|ruta-sqlite]
 *
 * - `postgres://` / `postgresql://` → Postgres (pg)
 * - cualquier otra cosa         → ruta de archivo SQLite (better-sqlite3)
 * - sin tercer argumento        → DATABASE_URL, si no DB_SQLITE_PATH, si no ./data/dev.sqlite
 */
async function main() {
  const [correoArg, password, destinoArg] = process.argv.slice(2);

  if (!correoArg || !password) {
    console.error('Uso: pnpm cambiar:password <correo> <nueva-password> [database-url|ruta-sqlite]');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('La contraseña debe tener al menos 8 caracteres.');
    process.exit(1);
  }

  const correo = correoArg.toLowerCase();
  const destino = destinoArg ?? process.env.DATABASE_URL ?? process.env.DB_SQLITE_PATH ?? './data/dev.sqlite';
  const esPostgres = /^postgres(ql)?:\/\//.test(destino);
  const passwordHash = hashPassword(password);

  let filas: number;

  if (esPostgres) {
    const client = new Client({ connectionString: destino });
    await client.connect();
    try {
      const res = await client.query(
        'UPDATE usuario SET password_hash = $1 WHERE correo = $2',
        [passwordHash, correo],
      );
      filas = res.rowCount ?? 0;
    } finally {
      await client.end();
    }
  } else {
    const db = new Database(destino);
    try {
      const res = db
        .prepare('UPDATE usuario SET password_hash = ? WHERE correo = ?')
        .run(passwordHash, correo);
      filas = res.changes;
    } finally {
      db.close();
    }
  }

  if (filas === 0) {
    console.error(`No existe ningún usuario con correo "${correo}" en ${esPostgres ? 'Postgres' : destino}.`);
    process.exit(1);
  }

  console.log(`Contraseña actualizada para ${correo}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
