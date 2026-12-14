import { readdirSync, readFileSync, mkdirSync, writeFileSync, statSync } from 'fs';
import { join, relative, dirname, resolve, sep } from 'path';

// Genera docs/architecture/dependencias-baseline.json: grafo de imports
// internos por archivo y agregado por módulo + ciclos entre módulos.
// Salida determinista (ordenada) para diffear contra futuras ejecuciones.

const SRC = resolve(__dirname, '..');
const OUT = resolve(SRC, '../docs/architecture/dependencias-baseline.json');

const IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;

function* archivos(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* archivos(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

function esTest(p: string): boolean {
  return p.endsWith('.test.ts') || p.endsWith('.spec.ts');
}

function relSrc(p: string): string {
  return relative(SRC, p).split(sep).join('/');
}

function moduloDe(rel: string): string {
  const parts = rel.split('/');
  if (parts[0] === 'modules') return parts[1];
  if (parts[0] === 'common' || parts[0] === 'database' || parts[0] === 'config') return parts[0];
  return '(raiz)';
}

function resolverImport(archivo: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(archivo), spec);
  for (const cand of [`${base}.ts`, join(base, 'index.ts')]) {
    try {
      if (statSync(cand).isFile()) return relSrc(cand).replace(/\.ts$/, '');
    } catch {
      /* no resolvible */
    }
  }
  return relSrc(base);
}

function ciclosEn(aristas: Map<string, Set<string>>): string[][] {
  const ciclos = new Map<string, string[]>();
  const pila: string[] = [];
  const enPila = new Set<string>();
  const visitado = new Set<string>();

  function dfs(nodo: string) {
    visitado.add(nodo);
    enPila.add(nodo);
    pila.push(nodo);
    for (const sig of aristas.get(nodo) ?? []) {
      if (enPila.has(sig)) {
        const ciclo = pila.slice(pila.indexOf(sig)).concat(sig);
        ciclos.set(ciclo.join(' -> '), ciclo);
      } else if (!visitado.has(sig)) {
        dfs(sig);
      }
    }
    pila.pop();
    enPila.delete(nodo);
  }

  for (const n of [...aristas.keys()].sort()) if (!visitado.has(n)) dfs(n);
  return [...ciclos.values()].sort((a, b) => a.join('->').localeCompare(b.join('->')));
}

const aristasArchivo: { desde: string; hacia: string }[] = [];
const porModulo = new Map<string, Map<string, Set<string>>>();

let nArchivos = 0;
for (const archivo of archivos(SRC)) {
  if (esTest(archivo)) continue;
  nArchivos++;
  const rel = relSrc(archivo).replace(/\.ts$/, '');
  const modDesde = moduloDe(rel);
  const contenido = readFileSync(archivo, 'utf8');
  for (const m of contenido.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!spec) continue;
    const destino = resolverImport(archivo, spec);
    if (!destino) continue;
    aristasArchivo.push({ desde: rel, hacia: destino });
    const modHacia = moduloDe(destino);
    if (modHacia === modDesde) continue;
    if (!porModulo.has(modDesde)) porModulo.set(modDesde, new Map());
    const hijos = porModulo.get(modDesde)!;
    if (!hijos.has(modHacia)) hijos.set(modHacia, new Set());
    hijos.get(modHacia)!.add(rel);
  }
}

aristasArchivo.sort((a, b) =>
  a.desde === b.desde ? a.hacia.localeCompare(b.hacia) : a.desde.localeCompare(b.desde),
);

const aristasModulo: { desde: string; hacia: string; archivos: number }[] = [];
const grafoModulo = new Map<string, Set<string>>();
for (const [desde, hijos] of porModulo) {
  grafoModulo.set(desde, new Set(hijos.keys()));
  for (const [hacia, archivosOrigen] of hijos) {
    aristasModulo.push({ desde, hacia, archivos: archivosOrigen.size });
  }
}
aristasModulo.sort((a, b) =>
  a.desde === b.desde ? a.hacia.localeCompare(b.hacia) : a.desde.localeCompare(b.desde),
);

const baseline = {
  descripcion:
    'Línea base del grafo de dependencias internas (CA-008). Tests excluidos. aristasArchivo: desde -> hacia (archivos sin extensión, relativos a src/). aristasModulo: módulo -> módulo con nº de archivos origen que importan.',
  archivos: nArchivos,
  aristasInternas: aristasArchivo.length,
  aristasModulo,
  ciclosModulo: ciclosEn(grafoModulo),
  aristasArchivo,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(baseline, null, 2)}\n`);

console.log(
  `${nArchivos} archivos, ${aristasArchivo.length} aristas internas, ` +
    `${aristasModulo.length} aristas entre módulos, ${baseline.ciclosModulo.length} ciclos → ${relative(process.cwd(), OUT)}`,
);
