import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Recoge todos los .ts bajo src/modules/<mod>/domain/ (cualquier profundidad). */
function archivosDominio(dir: string): string[] {
  const out: string[] = [];
  for (const entrada of readdirSync(dir)) {
    const ruta = join(dir, entrada);
    if (statSync(ruta).isDirectory()) out.push(...archivosDominio(ruta));
    else if (ruta.endsWith('.ts')) out.push(ruta);
  }
  return out;
}

describe('dominio puro — src/modules/*/domain/** sin @nestjs/typeorm', () => {
  const modulesDir = join(__dirname, '..', 'modules');
  const archivos = readdirSync(modulesDir)
    .map((m) => join(modulesDir, m, 'domain'))
    .filter((d) => {
      try {
        return statSync(d).isDirectory();
      } catch {
        return false;
      }
    })
    .flatMap(archivosDominio);

  it('hay al menos un archivo de dominio (el guardrail no escanea en vacío)', () => {
    assert.ok(archivos.length > 0);
  });

  it('ningún archivo de dominio importa @nestjs ni typeorm', () => {
    const specifiers = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;
    const violaciones: string[] = [];
    for (const a of archivos) {
      const fuente = readFileSync(a, 'utf8');
      for (const m of fuente.matchAll(specifiers)) {
        if (/^(@nestjs\/|@nestjs$|typeorm)/.test(m[1])) violaciones.push(`${a} -> ${m[1]}`);
      }
    }
    assert.deepEqual(violaciones, []);
  });
});
