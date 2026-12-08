/** Utilidades de paginación por cursor y filtros (spec 3). */
export interface Pagina<T> {
  datos: T[];
  siguiente_cursor: string | null;
}

export interface OpcionesPaginacion {
  limite?: number;
  cursor?: string;
}

export const LIMITE_MAXIMO = 200;
export const LIMITE_DEFECTO = 50;

export function parsearPaginacion(query: { limite?: string; cursor?: string }): {
  limite: number;
  cursor?: string;
} {
  const limite = Math.min(
    Math.max(Number(query.limite ?? LIMITE_DEFECTO) || LIMITE_DEFECTO, 1),
    LIMITE_MAXIMO,
  );
  return { limite, cursor: query.cursor || undefined };
}

/** Codifica/decodifica cursor opaco (base64url de JSON). */
export function codificarCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

export function decodificarCursor<T = Record<string, unknown>>(cursor?: string): T | undefined {
  if (!cursor) return undefined;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as T;
  } catch {
    return undefined;
  }
}

// ── keyset ───────────────────────────────────────────────────────────────

export interface ColumnaOrden {
  campo: string;
  dir: 'ASC' | 'DESC';
}

/**
 * ORDER BY estable multi-columna + WHERE keyset anidado:
 * `(c1 OP :v1) OR (c1 = :v1 AND c2 OP :v2) OR …` — OP es `<` en DESC y `>`
 * en ASC. Requiere que la última columna sea única (el id UUIDv7). Un cursor
 * corrupto/incompleto se ignora y devuelve la primera página, igual que
 * `decodificarCursor`.
 */
export function aplicarOrdenYCursor<T extends import('typeorm').ObjectLiteral>(
  qb: import('typeorm').SelectQueryBuilder<T>,
  alias: string,
  orden: ColumnaOrden[],
  cursor?: Record<string, unknown>,
): void {
  orden.forEach((o, i) => {
    const ref = `${alias}.${o.campo}`;
    if (i === 0) qb.orderBy(ref, o.dir);
    else qb.addOrderBy(ref, o.dir);
  });
  if (!cursor) return;
  const valido = orden.every(
    (o) => typeof cursor[o.campo] === 'string' || typeof cursor[o.campo] === 'number',
  );
  if (!valido) return;
  const params: Record<string, unknown> = {};
  const ramas: string[] = [];
  for (let i = 0; i < orden.length; i++) {
    const iguales = orden.slice(0, i).map((prev, j) => {
      params[`cur${j}`] = cursor[prev.campo];
      return `${alias}.${prev.campo} = :cur${j}`;
    });
    params[`cur${i}`] = cursor[orden[i].campo];
    const op = orden[i].dir === 'DESC' ? '<' : '>';
    ramas.push(`(${[...iguales, `${alias}.${orden[i].campo} ${op} :cur${i}`].join(' AND ')})`);
  }
  qb.andWhere(ramas.join(' OR '), params);
}

/**
 * Recorta la página keyset esperando `limite + 1` filas (fetch extra para
 * saber si hay siguiente). Codifica el cursor con los valores de la última
 * fila de la página.
 */
export function cortarPaginaKeyset<T>(
  filas: T[],
  limite: number,
  orden: ColumnaOrden[],
): { datos: T[]; siguiente_cursor: string | null } {
  const haySiguiente = filas.length > limite;
  const datos = haySiguiente ? filas.slice(0, limite) : filas;
  let siguiente_cursor: string | null = null;
  if (haySiguiente && datos.length) {
    const ultima = datos[datos.length - 1] as Record<string, unknown>;
    siguiente_cursor = codificarCursor(
      Object.fromEntries(orden.map((o) => [o.campo, ultima[o.campo]])),
    );
  }
  return { datos, siguiente_cursor };
}
