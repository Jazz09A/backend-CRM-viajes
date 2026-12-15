import { edadEn, type Categoria, type Respuesta } from './tipos';

export function toDecimalString(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '0.00';
  const normalizado = String(value).replace(',', '.').replace(/[^0-9.-]/g, '');
  const n = Number.parseFloat(normalizado);
  if (Number.isNaN(n)) return '0.00';
  return n.toFixed(2);
}

export function addDecimals(a: string, b: string): string {
  const cents = (v: string) => Math.round(Number.parseFloat(toDecimalString(v)) * 100);
  return ((cents(a) + cents(b)) / 100).toFixed(2);
}

export function subtractDecimals(a: string, b: string): string {
  const cents = (v: string) => Math.round(Number.parseFloat(toDecimalString(v)) * 100);
  return ((cents(a) - cents(b)) / 100).toFixed(2);
}

export function multiplyDecimal(a: string, factor: number): string {
  const cents = Math.round(Number.parseFloat(toDecimalString(a)) * 100);
  return ((cents * factor) / 100).toFixed(2);
}

export interface ResumenPagoReserva {
  totalUsd: string;
  abonadoUsd: string;
  saldoUsd: string;
}

/** Abonado = aprobado − reembolsado; abonado y saldo nunca negativos. */
export function resumenPagoReserva(reserva: {
  total_usd?: string | null;
  aprobado_usd?: string | null;
  reembolsado_usd?: string | null;
}): ResumenPagoReserva {
  const total = toDecimalString(reserva.total_usd);
  const abonado = noNegativo(
    subtractDecimals(toDecimalString(reserva.aprobado_usd), toDecimalString(reserva.reembolsado_usd)),
  );
  return { totalUsd: total, abonadoUsd: abonado, saldoUsd: noNegativo(subtractDecimals(total, abonado)) };
}

export function plural(n: number, singular: string, pluralForma: string): string {
  return `${n} ${n === 1 ? singular : pluralForma}`;
}

export interface ExtraCalculo {
  id: string;
  label: string;
  precio_usd: string;
  cantidad_max: number;
}

/**
 * Unidad de cobro de las tarifas base. `por_pareja`: las categorías
 * parejables se cobran por parejas y el pasajero sin pareja paga
 * `precio_individual_usd` (si falta, paga una unidad completa).
 */
export type UnidadPrecio = 'por_persona' | 'por_pareja';

/** Categorías que se agrupan en parejas; el resto siempre va por persona. */
export const CATEGORIAS_PAREJABLES: ReadonlySet<Categoria> = new Set(['Adulto']);

export interface TarifaCalculo {
  categoria: Categoria;
  /** Precio por unidad (persona, o pareja en categorías parejables). */
  precio_usd: string;
  /** Tarifa del pasajero sin pareja (sólo en tours `por_pareja`). */
  precio_individual_usd?: string;
}

export interface PasajeroCalculo {
  categoria: Categoria;
  respuestas?: Record<string, Respuesta>;
  /** Identidad opcional para el desglose nominal (ref = pasajero.id). */
  ref?: string;
  etiqueta?: string;
}

export interface EntradaCalculo {
  pasajeros: PasajeroCalculo[];
  tarifas: TarifaCalculo[];
  unidad_precio?: UnidadPrecio;
  camposExtra: ExtraCalculo[];
  respuestasGlobales: Record<string, Respuesta>;
  cuposOpcion?: { campo_id: string; opcion: string; cupo: number; agotados: number }[];
  promocion?: { tipo: 'porcentaje' | 'monto'; valor: number };
  saldoPrevio?: string;
}

export interface LineaPrecio {
  concepto: string;
  detalle: string;
  cantidad: number;
  precio_usd: string;
  total_usd: string;
  /** Pasajeros cubiertos por la línea (desglose por pareja/individual). */
  pasajeros?: { ref?: string; etiqueta?: string }[];
}

export interface ResultadoCalculo {
  lineas: LineaPrecio[];
  subtotal_usd: string;
  adicionales_usd: string;
  descuento_usd: string;
  total_usd: string;
  saldo_usd: string;
  advertencias: string[];
}

function noNegativo(valor: string): string {
  const normalizado = toDecimalString(valor);
  return Number.parseFloat(normalizado) < 0 ? '0.00' : normalizado;
}

function aCantidad(valor: Respuesta | undefined): number | null {
  if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  if (typeof valor === 'string' && valor.trim() !== '') {
    const n = Number.parseFloat(valor);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

function cantidadExtra(id: string, entrada: EntradaCalculo): number {
  const global = aCantidad(entrada.respuestasGlobales[id]);
  if (global !== null) return global;
  let total = 0;
  for (const pasajero of entrada.pasajeros) {
    const valor = aCantidad(pasajero.respuestas?.[id]);
    if (valor !== null) total += valor;
  }
  return total;
}

// ---------------------------------------------------------------------------
// Subtotal de tarifas por unidad de cobro (Strategy: una función por unidad)
// ---------------------------------------------------------------------------

interface SubtotalTarifas {
  lineas: LineaPrecio[];
  subtotal: string;
  advertencias: string[];
}

type EstrategiaSubtotal = (
  porCategoria: Map<Categoria, number>,
  tarifas: TarifaCalculo[],
  pasajeros?: { categoria: Categoria; ref?: string; etiqueta?: string }[],
) => SubtotalTarifas;

const sinTarifa = (categoria: Categoria): string =>
  `No tenemos tarifa para la categoría ${categoria}. Contacta a la agencia para regularizar el pago.`;

function contarPorCategoria(pasajeros: { categoria: Categoria }[]): Map<Categoria, number> {
  const porCategoria = new Map<Categoria, number>();
  for (const pasajero of pasajeros) {
    porCategoria.set(pasajero.categoria, (porCategoria.get(pasajero.categoria) ?? 0) + 1);
  }
  return porCategoria;
}

function lineaPorPersona(
  categoria: Categoria,
  cantidad: number,
  precioUnit: string,
): LineaPrecio {
  const unitario = toDecimalString(precioUnit);
  return {
    concepto: categoria,
    detalle: `${plural(cantidad, 'pasajero', 'pasajeros')} x $${unitario}`,
    cantidad,
    precio_usd: unitario,
    total_usd: multiplyDecimal(unitario, cantidad),
  };
}

const subtotalPorPersona: EstrategiaSubtotal = (porCategoria, tarifas) => {
  const resultado: SubtotalTarifas = { lineas: [], subtotal: '0.00', advertencias: [] };
  for (const [categoria, cantidad] of porCategoria) {
    const tarifa = tarifas.find((t) => t.categoria === categoria);
    if (!tarifa) {
      resultado.advertencias.push(sinTarifa(categoria));
      continue;
    }
    const linea = lineaPorPersona(categoria, cantidad, tarifa.precio_usd);
    resultado.lineas.push(linea);
    resultado.subtotal = addDecimals(resultado.subtotal, linea.total_usd);
  }
  return resultado;
};

const subtotalPorPareja: EstrategiaSubtotal = (porCategoria, tarifas, pasajeros) => {
  const resultado: SubtotalTarifas = { lineas: [], subtotal: '0.00', advertencias: [] };
  const sumar = (linea: LineaPrecio) => {
    resultado.lineas.push(linea);
    resultado.subtotal = addDecimals(resultado.subtotal, linea.total_usd);
  };
  for (const [categoria, cantidad] of porCategoria) {
    const tarifa = tarifas.find((t) => t.categoria === categoria);
    if (!tarifa) {
      resultado.advertencias.push(sinTarifa(categoria));
      continue;
    }
    if (!CATEGORIAS_PAREJABLES.has(categoria)) {
      sumar(lineaPorPersona(categoria, cantidad, tarifa.precio_usd));
      continue;
    }
    const identidades = pasajeros?.filter((p) => p.categoria === categoria && (p.ref || p.etiqueta));
    const nominal = identidades?.length === cantidad ? identidades : undefined;
    const parejas = Math.floor(cantidad / 2);
    const sueltos = cantidad - parejas * 2;
    if (parejas > 0) {
      const unitario = toDecimalString(tarifa.precio_usd);
      if (nominal) {
        for (let g = 0; g < parejas; g++) {
          const miembros = nominal.slice(g * 2, g * 2 + 2).map((p) => ({ ref: p.ref, etiqueta: p.etiqueta }));
          sumar({
            concepto: categoria,
            detalle: `Pareja ${g + 1}: ${miembros.map((m) => m.etiqueta ?? '').join(' + ')} x $${unitario}`,
            cantidad: 1,
            precio_usd: unitario,
            total_usd: unitario,
            pasajeros: miembros,
          });
        }
      } else {
        sumar({
          concepto: categoria,
          detalle: `${plural(parejas, 'pareja', 'parejas')} x $${unitario}`,
          cantidad: parejas,
          precio_usd: unitario,
          total_usd: multiplyDecimal(unitario, parejas),
        });
      }
    }
    if (sueltos > 0) {
      const individual = toDecimalString(tarifa.precio_individual_usd ?? tarifa.precio_usd);
      if (nominal) {
        for (const miembro of nominal.slice(parejas * 2)) {
          sumar({
            concepto: categoria,
            detalle: `${miembro.etiqueta ?? 'Pasajero'} (individual) x $${individual}`,
            cantidad: 1,
            precio_usd: individual,
            total_usd: individual,
            pasajeros: [{ ref: miembro.ref, etiqueta: miembro.etiqueta }],
          });
        }
      } else {
        sumar({
          concepto: categoria,
          detalle: `${plural(sueltos, 'pasajero individual', 'pasajeros individuales')} x $${individual}`,
          cantidad: sueltos,
          precio_usd: individual,
          total_usd: multiplyDecimal(individual, sueltos),
        });
      }
    }
  }
  return resultado;
};

/**
 * Asignación automática de parejas por orden: las categorías parejables
 * se agrupan de a dos por categoría (grupo numerado globalmente en orden
 * de aparición) y el último impar queda `individual`. Devuelve el rol por
 * índice del arreglo o `null` si el pasajero no aplica.
 */
export function asignarRolesCobro(
  pasajeros: { categoria: Categoria }[],
  unidad: UnidadPrecio | undefined,
): ({ rol_cobro: 'pareja' | 'individual'; pareja_grupo: number | null } | null)[] {
  const roles: ({ rol_cobro: 'pareja' | 'individual'; pareja_grupo: number | null } | null)[] =
    pasajeros.map(() => null);
  if (unidad !== 'por_pareja') return roles;
  let siguienteGrupo = 1;
  for (const categoria of CATEGORIAS_PAREJABLES) {
    const indices = pasajeros
      .map((p, i) => (p.categoria === categoria ? i : -1))
      .filter((i) => i >= 0);
    for (let k = 0; k < indices.length; k += 2) {
      const [a, b] = [indices[k], indices[k + 1]];
      if (b !== undefined) {
        roles[a] = { rol_cobro: 'pareja', pareja_grupo: siguienteGrupo };
        roles[b] = { rol_cobro: 'pareja', pareja_grupo: siguienteGrupo };
        siguienteGrupo += 1;
      } else {
        roles[a] = { rol_cobro: 'individual', pareja_grupo: null };
      }
    }
  }
  return roles;
}

/** Estrategias de subtotal por unidad de cobro (extensible: una por unidad). */
export const ESTRATEGIAS_UNIDAD: Record<UnidadPrecio, EstrategiaSubtotal> = {
  por_persona: subtotalPorPersona,
  por_pareja: subtotalPorPareja,
};

export function calcularPrecio(entrada: EntradaCalculo): ResultadoCalculo {
  const tarifasBase = ESTRATEGIAS_UNIDAD[entrada.unidad_precio ?? 'por_persona'](
    contarPorCategoria(entrada.pasajeros),
    entrada.tarifas,
    entrada.pasajeros,
  );
  const advertencias: string[] = [...tarifasBase.advertencias];
  const lineas: LineaPrecio[] = [...tarifasBase.lineas];
  const subtotal = tarifasBase.subtotal;

  let adicionales = '0.00';
  for (const extra of entrada.camposExtra) {
    const cantidad = cantidadExtra(extra.id, entrada);
    if (cantidad <= 0) continue;
    if (extra.cantidad_max > 0 && cantidad > extra.cantidad_max) {
      advertencias.push(
        `La cantidad de «${extra.label}» (${cantidad}) supera el máximo permitido (${extra.cantidad_max}).`,
      );
    }
    const unitario = toDecimalString(extra.precio_usd);
    const total = multiplyDecimal(unitario, cantidad);
    lineas.push({
      concepto: extra.label,
      detalle: `${plural(cantidad, 'unidad', 'unidades')} x $${unitario}`,
      cantidad,
      precio_usd: unitario,
      total_usd: total,
    });
    adicionales = addDecimals(adicionales, total);
  }

  const base = addDecimals(subtotal, adicionales);
  let descuento = '0.00';
  if (entrada.promocion) {
    if (entrada.promocion.tipo === 'porcentaje') {
      descuento = multiplyDecimal(base, entrada.promocion.valor / 100);
    } else {
      descuento = toDecimalString(entrada.promocion.valor);
    }
    if (Number.parseFloat(descuento) > Number.parseFloat(base)) descuento = base;
  }

  const total = noNegativo(subtractDecimals(base, descuento));
  const saldo = noNegativo(subtractDecimals(total, entrada.saldoPrevio ?? '0.00'));

  return {
    lineas,
    subtotal_usd: subtotal,
    adicionales_usd: adicionales,
    descuento_usd: toDecimalString(descuento),
    total_usd: total,
    saldo_usd: saldo,
    advertencias,
  };
}

// ---------------------------------------------------------------------------
// Pricing administrado (precio gestionado por la agencia)
// ---------------------------------------------------------------------------

export interface LineaAdminCalculo {
  concepto: string;
  cantidad: number;
  precio_unit_usd: string;
}

export interface AjusteAdminCalculo {
  tipo: 'descuento' | 'recargo';
  monto_usd: string;
  motivo?: string;
}

export interface EntradaCalculoAdministrado {
  pasajeros: { categoria: Categoria; ref?: string; etiqueta?: string }[];
  tarifas: TarifaCalculo[];
  unidad_precio?: UnidadPrecio;
  /** Cargos extra gestionados por el admin (reserva_linea tipo 'extra'). */
  lineas?: LineaAdminCalculo[];
  /** Ajustes manuales del admin (reserva_ajuste origen 'manual'). */
  ajustes?: AjusteAdminCalculo[];
  saldoPrevio?: string;
}

/**
 * Precio administrado: la base de tarifas se calcula con los pasajeros
 * reales; el admin solo gestiona deltas (extras tipo toldo y ajustes con
 * motivo). Misma forma de salida que `ResultadoCalculo`.
 */
export function calcularPrecioAdministrado(entrada: EntradaCalculoAdministrado): ResultadoCalculo {
  const tarifasBase = ESTRATEGIAS_UNIDAD[entrada.unidad_precio ?? 'por_persona'](
    contarPorCategoria(entrada.pasajeros),
    entrada.tarifas,
    entrada.pasajeros,
  );
  const advertencias: string[] = [...tarifasBase.advertencias];
  const lineas: LineaPrecio[] = [...tarifasBase.lineas];
  const subtotal = tarifasBase.subtotal;

  let adicionales = '0.00';
  for (const linea of entrada.lineas ?? []) {
    const cantidad = Math.max(0, Math.floor(linea.cantidad));
    if (cantidad <= 0) continue;
    const unitario = toDecimalString(linea.precio_unit_usd);
    const total = multiplyDecimal(unitario, cantidad);
    lineas.push({
      concepto: linea.concepto,
      detalle: `${plural(cantidad, 'unidad', 'unidades')} x $${unitario}`,
      cantidad,
      precio_usd: unitario,
      total_usd: total,
    });
    adicionales = addDecimals(adicionales, total);
  }

  let recargos = '0.00';
  let descuentos = '0.00';
  for (const ajuste of entrada.ajustes ?? []) {
    const monto = toDecimalString(ajuste.monto_usd);
    const concepto = ajuste.motivo?.trim() || (ajuste.tipo === 'descuento' ? 'Descuento' : 'Recargo');
    if (ajuste.tipo === 'descuento') {
      descuentos = addDecimals(descuentos, monto);
      lineas.push({ concepto, detalle: 'Descuento administrativo', cantidad: 1, precio_usd: `-${monto}`, total_usd: `-${monto}` });
    } else {
      recargos = addDecimals(recargos, monto);
      lineas.push({ concepto, detalle: 'Recargo administrativo', cantidad: 1, precio_usd: monto, total_usd: monto });
      adicionales = addDecimals(adicionales, monto);
    }
  }

  const base = addDecimals(subtotal, adicionales);
  const total = noNegativo(subtractDecimals(base, descuentos));
  const saldo = noNegativo(subtractDecimals(total, entrada.saldoPrevio ?? '0.00'));

  return {
    lineas,
    subtotal_usd: subtotal,
    adicionales_usd: adicionales,
    descuento_usd: toDecimalString(descuentos),
    total_usd: total,
    saldo_usd: saldo,
    advertencias,
  };
}

export function categoriaPorEdad(
  tarifas: { categoria: Categoria; edad_min: number; edad_max: number }[],
  fechaSalida: string,
  fechaNacimiento: string,
): Categoria | null {
  const edad = edadEn(fechaNacimiento, fechaSalida);
  if (edad === null) return null;
  const tarifa = tarifas.find((t) => edad >= t.edad_min && edad <= t.edad_max);
  return tarifa ? tarifa.categoria : null;
}

export function detectarOpcionesAgotadas(
  cuposOpcion: { campo_id: string; opcion: string; cupo: number; agotados: number }[],
  respuestas: Record<string, Respuesta>,
): Record<string, boolean> {
  const agotadas: Record<string, boolean> = {};
  const estadoPorOpcion = new Map<string, boolean>();
  for (const cupo of cuposOpcion) {
    const clave = `${cupo.campo_id}:${cupo.opcion}`;
    const agotado = cupo.cupo <= cupo.agotados;
    estadoPorOpcion.set(clave, agotado);
    if (agotado) agotadas[clave] = true;
  }
  for (const [campoId, valor] of Object.entries(respuestas)) {
    const valores = Array.isArray(valor) ? valor : [valor];
    for (const v of valores) {
      if (typeof v !== 'string') continue;
      const clave = `${campoId}:${v}`;
      if (estadoPorOpcion.get(clave) === true) agotadas[clave] = true;
    }
  }
  return agotadas;
}
