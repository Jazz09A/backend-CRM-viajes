/**
 * Reset de contraseña contra la base de datos de producción (Postgres/Neon).
 *
 * Uso:
 *   pnpm reset:password:prod
 *   pnpm reset:password:prod -- --correo alvarodev@escapatetour.app
 *   pnpm reset:password:prod -- --correo x@y.z --dry-run
 *   pnpm reset:password:prod -- --correo x@y.z --url "postgresql://..."
 *
 * Comportamiento:
 * - La contraseña se pide por terminal y NO se muestra ni queda en el historial.
 * - Si `DATABASE_URL` (de .env.local/.env o --url) falla por autenticación,
 *   ofrece pegar una URL válida en el momento.
 * - Exige escribir RESET para confirmar (omite con --yes).
 * - Actualiza password_hash, limpia bloqueo/intentos y revoca sesiones activas,
 *   todo en una transacción. Verifica el hash antes del COMMIT.
 * - --dry-run hace todo y termina con ROLLBACK.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Client } from 'pg';
import { hashPassword, verificarPassword } from '../common/crypto.util';

// ── Carga de entorno sin dependencias externas (no pisa variables ya seteadas) ──
function loadEnvFile(path: string): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
loadEnvFile('.env.local');
loadEnvFile('.env');

// ── Argumentos ────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const hasFlag = (name: string) => argv.includes(name);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const DRY_RUN = hasFlag('--dry-run');
const SKIP_CONFIRM = hasFlag('--yes');

// ── Entrada de terminal ───────────────────────────────────────────────────────
interface Reader {
  /** Lee una línea. Con hidden=true no hace eco (contraseñas). */
  line(question: string, hidden?: boolean): Promise<string>;
  close(): void;
}

function createReader(): Reader {
  const stdin = process.stdin;

  // Sin TTY (pipe/CI): una sola interfaz con cola, para no perder líneas ya
  // bufferizadas entre preguntas.
  if (!stdin.isTTY) {
    const rl = createInterface({ input: stdin });
    const queue: string[] = [];
    const waiters: Array<(value: string) => void> = [];
    let closed = false;
    rl.on('line', (line) => {
      const waiter = waiters.shift();
      if (waiter) waiter(line);
      else queue.push(line);
    });
    rl.on('close', () => {
      closed = true;
      while (waiters.length) waiters.shift()!('');
    });
    return {
      line(question) {
        process.stdout.write(question);
        if (queue.length) return Promise.resolve(queue.shift()!);
        if (closed) return Promise.resolve('');
        return new Promise((resolve) => waiters.push(resolve));
      },
      close() {
        rl.close();
      },
    };
  }

  // TTY: modo raw para poder ocultar el eco. Un solo lector reutilizable.
  let busy = false;
  return {
    line(question, hidden = false) {
      if (busy) throw new Error('Lector de terminal ocupado.');
      busy = true;
      return new Promise((resolve, reject) => {
        process.stdout.write(question);
        stdin.setRawMode(true);
        stdin.resume();
        stdin.setEncoding('utf8');

        let value = '';
        const cleanup = () => {
          stdin.removeListener('data', onData);
          if (stdin.isTTY) stdin.setRawMode(false);
          stdin.pause();
          busy = false;
        };

        const onData = (chunk: string) => {
          for (const ch of chunk) {
            if (ch === '\r' || ch === '\n') {
              cleanup();
              process.stdout.write('\n');
              resolve(value);
              return;
            }
            if (ch === '\u0003') {
              cleanup();
              process.stdout.write('\n');
              reject(new Error('Cancelado por el usuario.'));
              return;
            }
            if (ch === '\u007f' || ch === '\b') {
              if (value.length > 0) {
                value = value.slice(0, -1);
                if (!hidden) process.stdout.write('\b \b');
              }
              continue;
            }
            if (ch === '\t') continue;
            if (ch >= ' ') {
              value += ch;
              if (!hidden) process.stdout.write(ch);
            }
          }
        };

        stdin.on('data', onData);
      });
    },
    close() {
      if (stdin.isTTY) stdin.setRawMode(false);
    },
  };
}

const reader = createReader();

function fail(message: string): never {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return '(host no reconocido)';
  }
}

async function conectar(url: string): Promise<Client> {
  const client = new Client({ connectionString: url });
  await client.connect();
  return client;
}

async function main(): Promise<void> {
  let url = opt('--url') ?? process.env.DATABASE_URL;
  if (!url) {
    fail(
      'No hay DATABASE_URL. Define DATABASE_URL en el entorno, en backend/.env.local, o usa --url "postgresql://...".',
    );
  }
  if (!/^postgres(ql)?:\/\//.test(url)) {
    fail('La URL debe ser de Postgres (postgres:// o postgresql://). Este script no toca SQLite.');
  }

  const correo = ((opt('--correo') ?? (await reader.line('Correo del usuario: '))) as string)
    .trim()
    .toLowerCase();
  if (!correo || !correo.includes('@')) fail('Correo inválido.');

  const password = await reader.line('Nueva contraseña: ', true);
  if (password.length < 8) fail('La contraseña debe tener al menos 8 caracteres.');
  const confirm = await reader.line('Repite la contraseña: ', true);
  if (password !== confirm) fail('Las contraseñas no coinciden.');

  // Conexión con reintento si las credenciales del entorno están vencidas.
  let client: Client;
  try {
    client = await conectar(url);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const esAuth = /authentication failed|password authentication/i.test(message);
    if (!esAuth) throw err;
    console.error('\nNo se pudo autenticar con la DATABASE_URL configurada.');
    const answer = await reader.line('¿Pegar una DATABASE_URL válida ahora? [s/N]: ');
    if (!/^s/i.test(answer)) fail('Conexión cancelada.');
    url = await reader.line('DATABASE_URL: ', true);
    if (!/^postgres(ql)?:\/\//.test(url)) fail('URL inválida.');
    client = await conectar(url);
  }

  try {
    console.log(`\nDestino : ${hostOf(url)}`);
    console.log(`Usuario : ${correo}`);
    if (DRY_RUN) console.log('Modo    : DRY-RUN (hará ROLLBACK)');

    // Verificar existencia antes de pedir la confirmación (lectura, sin efectos).
    const found = await client.query(
      'SELECT id, correo, nombre, activo FROM usuario WHERE correo = $1',
      [correo],
    );
    if (found.rowCount === 0) fail(`No existe ningún usuario con correo "${correo}".`);
    const usuario = found.rows[0] as { id: string; correo: string; nombre: string; activo: boolean };

    if (!SKIP_CONFIRM) {
      const answer = await reader.line('Escribe RESET para confirmar el cambio en producción: ');
      if (answer !== 'RESET') fail('Cancelado (no se escribió RESET).');
    }

    const hash = hashPassword(password);
    const ahora = new Date().toISOString();

    await client.query('BEGIN');
    try {
      await client.query(
        `UPDATE usuario
            SET password_hash = $1,
                intentos_fallidos = 0,
                bloqueado_hasta = NULL,
                actualizado_en = $2
          WHERE id = $3`,
        [hash, ahora, usuario.id],
      );

      const sesiones = await client.query(
        `UPDATE sesion
            SET revocada_en = $1
          WHERE usuario_id = $2 AND revocada_en IS NULL`,
        [ahora, usuario.id],
      );

      const check = await client.query('SELECT password_hash FROM usuario WHERE id = $1', [
        usuario.id,
      ]);
      if (!verificarPassword(password, check.rows[0].password_hash as string)) {
        throw new Error('La verificación del hash nuevo falló; se revierte todo.');
      }

      if (DRY_RUN) {
        await client.query('ROLLBACK');
        console.log('\n✔ DRY-RUN correcto: hash válido, ROLLBACK aplicado. No se cambió nada.');
      } else {
        await client.query('COMMIT');
        console.log(`\n✔ Contraseña actualizada para ${usuario.correo} (${usuario.nombre}).`);
        console.log(`✔ Sesiones revocadas: ${sesiones.rowCount ?? 0}.`);
        console.log('  Deberás iniciar sesión de nuevo en todos los dispositivos.');
      }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

// Restaura el terminal si algo sale mal mientras está en modo raw.
process.on('exit', () => {
  if (process.stdin.isTTY && process.stdin.isRaw) process.stdin.setRawMode(false);
});

main()
  .then(() => reader.close())
  .catch((err) => {
    reader.close();
    console.error(`\n✖ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
