// Auditoría de controllers (CA-502, plan §8): cada *.controller.ts debe
// parsear + delegar + devolver — sin typeorm/entities/domain y declarando
// autenticación con @Roles o @Public (clase o método).
// Salida: tabla por archivo; exit 1 si alguna regla falla.
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..');
const LIMITE_LINEAS = 150; // salvo controllers de mapeo puro (adminfx, publico)
const EXENTOS_LINEAS = new Set(['adminfx.controller.ts', 'publico.controller.ts']);

const PROHIBIDOS: { nombre: string; re: RegExp }[] = [
  { nombre: 'typeorm', re: /from ['"]typeorm['"]/ },
  { nombre: '@InjectDataSource', re: /@InjectDataSource/ },
  { nombre: '@InjectRepository', re: /@InjectRepository/ },
  { nombre: 'Repository<', re: /\bRepository</ },
  { nombre: 'database/entities', re: /database\/entities/ },
  { nombre: 'domain/', re: /from ['"][^'"]*\/domain\// },
];

interface Resultado {
  archivo: string;
  lineas: number;
  auth: string;
  throws: number;
  violaciones: string[];
}

function* archivos(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* archivos(p);
    else if (p.endsWith('.controller.ts')) yield p;
  }
}

let fallos = 0;
const filas: Resultado[] = [];

for (const archivo of archivos(SRC)) {
  const src = readFileSync(archivo, 'utf8');
  const nombre = archivo.split('/').pop()!;
  const violaciones = PROHIBIDOS.filter((p) => p.re.test(src)).map((p) => p.nombre);

  const tieneRoles = /@Roles\(/.test(src);
  const tienePublic = /@Public\(/.test(src);
  if (!tieneRoles && !tienePublic) violaciones.push('sin @Roles/@Public');

  const lineas = src.split('\n').length;
  const aviso = lineas > LIMITE_LINEAS && !EXENTOS_LINEAS.has(nombre);

  fallos += violaciones.length + (aviso ? 1 : 0);
  filas.push({
    archivo: nombre,
    lineas,
    auth: tieneRoles ? 'roles' : tienePublic ? 'public' : '—',
    throws: (src.match(/\bthrow\b/g) ?? []).length,
    violaciones: aviso ? [...violaciones, `>${LIMITE_LINEAS} líneas`] : violaciones,
  });
}

filas.sort((a, b) => a.archivo.localeCompare(b.archivo));
for (const f of filas) {
  const estado = f.violaciones.length ? `FALLO: ${f.violaciones.join(', ')}` : 'ok';
  console.log(`${f.archivo.padEnd(32)} ${String(f.lineas).padStart(4)} líneas  auth:${f.auth.padEnd(6)} throws:${f.throws}  ${estado}`);
}
console.log(`\n${filas.length} controllers auditados · ${fallos} violaciones`);
process.exit(fallos ? 1 : 0);
