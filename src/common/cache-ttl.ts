/**
 * Caché en memoria con TTL para datos casi estáticos (catálogos, config).
 * Nunca cachear datos de reservas/pasajeros ni nada sensible.
 */
export class CacheTtl {
  private readonly entradas = new Map<string, { valor: unknown; expira: number }>();

  async obtener<T>(clave: string, ttlMs: number, cargar: () => Promise<T>): Promise<T> {
    const hit = this.entradas.get(clave);
    if (hit && hit.expira > Date.now()) return hit.valor as T;
    const valor = await cargar();
    this.entradas.set(clave, { valor, expira: Date.now() + ttlMs });
    return valor;
  }

  limpiar(clave?: string): void {
    if (clave === undefined) this.entradas.clear();
    else this.entradas.delete(clave);
  }
}
