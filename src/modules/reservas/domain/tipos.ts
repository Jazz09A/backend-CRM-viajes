export type Respuesta = string | number | boolean | string[] | null;
export type Categoria = string;
export type TipoDocumento = 'V' | 'E' | 'P' | 'OTRO';

export type MomentoComida = 'desayuno' | 'almuerzo' | 'cena';

export interface CampoDef {
  id: string;
  label: string;
  ayuda?: string;
  tipo: string;
  alcance: 'por_reserva' | 'por_pasajero';
  obligatorio?: boolean;
  aplica_a?: Categoria[];
  permite_por_pasajero?: boolean;
  visible_si?: { campo: string } & Record<string, unknown>;
  opciones?: { valor: string; label: string; cupo?: number; agotada?: boolean; precio_usd?: string; cantidad_max?: number }[];
  precio_usd?: string;
  cantidad_max?: number;
  unidad?: string;
  max_length?: number;
  min?: number;
  max?: number;
  step?: number;
  valor_defecto?: unknown;
  /** Marca de origen para opciones dinámicas: `puntos_salida` usa el catálogo global. */
  fuente?: string;
  /**
   * Comida por día de viajes con pernocta: `momento` + `dia` ordenan las
   * columnas de los manifiestos y la cocina. Los ids estables son
   * `desayuno_dia_N`, `almuerzo_dia_N`, `cena_dia_N`.
   */
  comida?: { momento: MomentoComida; dia: number };
  /**
   * Puntos del catálogo que NO se pueden elegir (p. ej. los de Caracas),
   * agrupados por ciudad y mostrados sólo como referencia en el formulario.
   */
  puntos_referencia?: { ciudad: string; puntos: { clave: string; nombre: string; hora: string; referencia?: string | null }[] }[];
  /** Agrupación funcional; `comida` se oculta con el flag global de comidas. */
  grupo?: string;
}

/**
 * ¿El campo es una selección de comida (almuerzo, menú infantil…)?
 * Con el flag global `comidas_deshabilitadas` estos campos se ocultan del
 * formulario público sin borrarlos de la definición.
 *
 * Además reconoce los ids de los formularios anteriores a la marca `grupo`
 * (`almuerzo`, `menu_infantil`, `desayuno`, `sabor_desayuno`), para no
 * depender de republicar formularios ya publicados.
 */
const CAMPOS_COMIDA_LEGADO: ReadonlySet<string> = new Set([
  'almuerzo',
  'menu_infantil',
  'desayuno',
  'sabor_desayuno',
]);

export function esCampoComida(campo: CampoDef): boolean {
  return campo.grupo === 'comida' || campo.comida != null || CAMPOS_COMIDA_LEGADO.has(campo.id);
}

/**
 * ¿El campo sus opciones vienen del catálogo global de puntos de salida?
 * Se reconoce por la marca explícita o por la convención de id establecida
 * desde la primera versión de los formularios.
 */
export function esCampoPuntoSalida(campo: CampoDef): boolean {
  return campo.fuente === 'puntos_salida' || campo.id === 'punto_abordaje';
}

/** "06:30" → "6:30 a. m." para las etiquetas visibles al cliente. */
export function horaLegible(hora: string): string {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(hora ?? '').trim());
  if (!m) return hora;
  const h = Number(m[1]);
  const minutos = m[2];
  const sufijo = h < 12 ? 'a. m.' : 'p. m.';
  const doce = h % 12 === 0 ? 12 : h % 12;
  return `${doce}:${minutos} ${sufijo}`;
}

export interface ContextoFormulario {
  campos: CampoDef[];
  globales: Record<string, Respuesta>;
  porPasajero: Record<string, Record<string, Respuesta>>;
  categorias: Record<string, Categoria>;
  agotadas?: Record<string, boolean>;
}

export function isValidEmail(correo: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test((correo || '').trim().toLowerCase());
}

export function isValidPhone(telefono: string): boolean {
  const d = (telefono || '').replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15;
}

export function edadEn(fechaNacimiento: string, fechaReferencia: string): number | null {
  if (!fechaNacimiento || !fechaReferencia) return null;
  const nac = new Date(`${fechaNacimiento.slice(0, 10)}T00:00:00.000Z`);
  const ref = new Date(`${fechaReferencia.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(nac.getTime()) || Number.isNaN(ref.getTime())) return null;
  let edad = ref.getUTCFullYear() - nac.getUTCFullYear();
  const m = ref.getUTCMonth() - nac.getUTCMonth();
  if (m < 0 || (m === 0 && ref.getUTCDate() < nac.getUTCDate())) edad -= 1;
  return edad;
}

/** Días entre la fecha de referencia y el cumpleaños más cercano (negativo si ya pasó). */
export function diasHastaCumpleanos(
  fechaNacimiento: string,
  fechaReferencia: string,
): number | null {
  if (!fechaNacimiento || !fechaReferencia) return null;
  const nac = new Date(`${fechaNacimiento.slice(0, 10)}T00:00:00.000Z`);
  const ref = new Date(`${fechaReferencia.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(nac.getTime()) || Number.isNaN(ref.getTime())) return null;
  const anio = ref.getUTCFullYear();
  const dias = [anio - 1, anio, anio + 1].map((destino) => {
    const cumple = new Date(Date.UTC(destino, nac.getUTCMonth(), nac.getUTCDate()));
    return Math.round((cumple.getTime() - ref.getTime()) / 86_400_000);
  });
  return dias.reduce((mejor, actual) =>
    Math.abs(actual) < Math.abs(mejor) ? actual : mejor,
  );
}

/** Fecha local YYYY-MM-DD de `ahora` (inyectada: el dominio no lee el reloj del sistema). */
export function hoyIso(ahora: Date): string {
  const m = String(ahora.getMonth() + 1).padStart(2, '0');
  const d = String(ahora.getDate()).padStart(2, '0');
  return `${ahora.getFullYear()}-${m}-${d}`;
}


/** Estados de la reserva (la unión canónica vive también en database/entities;
 * tipado estructural: un drift rompe el typecheck al pasar la entidad). */
export type EstadoReserva =
  | 'enlace_creado'
  | 'en_registro'
  | 'pendiente_firma'
  | 'pendiente_pago'
  | 'pago_en_verificacion'
  | 'confirmada'
  | 'completada'
  | 'cancelada'
  | 'expirada';

export type EstadoPagoReserva =
  | 'sin_pago'
  | 'reportado'
  | 'parcial'
  | 'pagado'
  | 'rechazado'
  | 'reembolsado';

export type PasoRegistro = 'titular' | 'acompanantes' | 'preguntas' | 'resumen';
