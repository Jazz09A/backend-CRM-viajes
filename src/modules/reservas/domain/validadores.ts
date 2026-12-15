import { DomainError } from '../../../common/errors';
import type { CampoDef, Categoria, ContextoFormulario, Respuesta } from './tipos';
import { edadEn, hoyIso, isValidEmail, isValidPhone } from './tipos';

export interface ResultadoValidacion {
  ok: boolean;
  mensaje?: string;
}

export function validarNombre(nombre: string): ResultadoValidacion {
  const limpio = nombre.trim();
  if (limpio.length === 0) {
    return { ok: false, mensaje: 'Escribe el nombre del pasajero, por ejemplo Juan Pérez' };
  }
  if (limpio.length > 120) {
    return { ok: false, mensaje: 'El nombre no puede tener más de 120 caracteres' };
  }
  return { ok: true };
}

export function validarDocumento(tipo: string, documento: string): ResultadoValidacion {
  const limpio = documento.trim();
  if (limpio.length === 0) {
    return { ok: false, mensaje: 'Escribe el número de documento, por ejemplo 12345678' };
  }
  if (tipo === 'V' || tipo === 'E') {
    if (!/^\d+$/.test(limpio)) {
      return { ok: false, mensaje: 'La cédula debe tener solo números, por ejemplo 12345678' };
    }
    if (limpio.length < 6 || limpio.length > 9) {
      return { ok: false, mensaje: 'La cédula debe tener entre 6 y 9 dígitos, por ejemplo 12345678' };
    }
    return { ok: true };
  }
  if (tipo === 'P') {
    if (!/^[a-zA-Z0-9]+$/.test(limpio)) {
      return { ok: false, mensaje: 'El pasaporte debe tener solo letras y números, por ejemplo A1234567' };
    }
    if (limpio.length < 6 || limpio.length > 12) {
      return { ok: false, mensaje: 'El pasaporte debe tener entre 6 y 12 caracteres, por ejemplo A1234567' };
    }
    return { ok: true };
  }
  if (limpio.length < 3 || limpio.length > 32) {
    return { ok: false, mensaje: 'El documento debe tener entre 3 y 32 caracteres, por ejemplo DOC-1234' };
  }
  return { ok: true };
}

export function validarFechaNacimiento(fecha: string, ahora: Date): ResultadoValidacion {
  const limpio = fecha.trim();
  if (limpio.length === 0) {
    return { ok: false, mensaje: 'Escribe la fecha de nacimiento, por ejemplo 1990-05-14' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(limpio)) {
    return { ok: false, mensaje: 'Escribe la fecha de nacimiento en formato AAAA-MM-DD, por ejemplo 1990-05-14' };
  }
  const [anio, mes, dia] = limpio.split('-').map((n) => Number.parseInt(n, 10));
  const fechaUtc = new Date(Date.UTC(anio, mes - 1, dia));
  if (fechaUtc.getUTCFullYear() !== anio || fechaUtc.getUTCMonth() !== mes - 1 || fechaUtc.getUTCDate() !== dia) {
    return { ok: false, mensaje: 'Esa fecha no existe. Revisa el día y el mes, por ejemplo 1990-05-14' };
  }
  if (limpio > hoyIso(ahora)) {
    return { ok: false, mensaje: 'La fecha de nacimiento no puede ser una fecha futura' };
  }
  const edad = edadEn(limpio, hoyIso(ahora));
  if (edad === null || edad > 120) {
    return { ok: false, mensaje: 'Revisa la fecha de nacimiento: no parece correcta' };
  }
  return { ok: true };
}

export function validarTelefono(telefono: string): ResultadoValidacion {
  const limpio = telefono.trim();
  if (limpio.length === 0) {
    return { ok: false, mensaje: 'Escribe el teléfono de contacto, por ejemplo +58 412 1234567' };
  }
  if (!isValidPhone(limpio)) {
    return { ok: false, mensaje: 'Escribe un teléfono válido, por ejemplo +58 412 1234567' };
  }
  return { ok: true };
}

export function validarCorreo(correo: string): ResultadoValidacion {
  const limpio = correo.trim();
  if (limpio.length === 0) {
    return { ok: false, mensaje: 'Escribe el correo, por ejemplo nombre@gmail.com' };
  }
  if (!isValidEmail(limpio)) {
    return { ok: false, mensaje: 'Escribe un correo válido, por ejemplo nombre@gmail.com' };
  }
  return { ok: true };
}

function claveDocumento(tipo: string, documento: string): string {
  const limpio = documento.trim();
  if (tipo === 'OTRO') return `OTRO:${limpio.toUpperCase().replace(/\s+/g, ' ')}`;
  return limpio.replace(/\D/g, '');
}

export function validarDocumentosUnicos(
  documentos: { tipo_doc: string; documento: string }[],
): { ok: boolean; mensaje?: string; indiceDuplicado?: number } {
  const vistos = new Map<string, number>();
  for (const [indice, doc] of documentos.entries()) {
    const clave = claveDocumento(doc.tipo_doc, doc.documento);
    if (clave.length === 0) continue;
    if (vistos.has(clave)) {
      return { ok: false, mensaje: 'Este documento ya está en la reserva', indiceDuplicado: indice };
    }
    vistos.set(clave, indice);
  }
  return { ok: true };
}

const TIPOS_SOPORTADOS = new Set(['text', 'textarea', 'select', 'multiselect', 'checkbox', 'number', 'date', 'extra']);
const LONGITUD_TEXTO = 500;
const LONGITUD_TEXTAREA = 1000;

function esVacio(valor: Respuesta | undefined): boolean {
  if (valor === null || valor === undefined) return true;
  if (valor === '') return true;
  if (Array.isArray(valor) && valor.length === 0) return true;
  if (valor === false) return true;
  return false;
}

function valoresIguales(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }
  return a === b;
}

export function evaluarCondicion(cond: Record<string, unknown>, respuestas: Record<string, Respuesta>): boolean {
  const actual = respuestas[cond.campo as string];
  const resultados: boolean[] = [];
  if ('igual_a' in cond) resultados.push(valoresIguales(actual ?? null, cond.igual_a));
  if ('en' in cond) {
    const opciones = Array.isArray(cond.en) ? (cond.en as unknown[]) : [];
    resultados.push(opciones.some((opcion) => valoresIguales(actual ?? null, opcion)));
  }
  if ('distinto_de' in cond) resultados.push(!valoresIguales(actual ?? null, cond.distinto_de));
  if ('no_vacio' in cond) resultados.push(!esVacio(actual));
  if (resultados.length === 0) return true;
  return resultados.every(Boolean);
}

function esVisible(campo: CampoDef, respuestas: Record<string, Respuesta>): boolean {
  const condicion = campo.visible_si;
  if (!condicion) return true;
  return evaluarCondicion(condicion, respuestas);
}

function dependenciaFueraDeAlcance(campo: CampoDef, dependencia: CampoDef): boolean {
  if (campo.alcance === 'por_reserva' && dependencia.alcance === 'por_pasajero') return true;
  if (
    campo.alcance === 'por_pasajero' &&
    dependencia.alcance === 'por_reserva' &&
    dependencia.permite_por_pasajero !== true
  ) {
    return true;
  }
  return false;
}

function respuestasDeAmbito(
  campo: CampoDef,
  ctx: ContextoFormulario,
  refPasajero?: string,
): Record<string, Respuesta> {
  if (campo.alcance === 'por_pasajero') {
    if (!refPasajero) return {};
    return { ...ctx.globales, ...(ctx.porPasajero[refPasajero] ?? {}) };
  }
  return ctx.globales;
}

function campoAplicaA(campo: CampoDef, categoria: Categoria): boolean {
  const categorias = campo.aplica_a ?? [];
  return categorias.length === 0 || categorias.includes(categoria);
}

function visibleEnContexto(
  campo: CampoDef,
  ctx: ContextoFormulario,
  refPasajero: string | undefined,
  porId: Map<string, CampoDef>,
): boolean {
  const condicion = campo.visible_si;
  if (!condicion) return true;
  const dependencia = porId.get(condicion.campo as string);
  if (dependencia && dependenciaFueraDeAlcance(campo, dependencia)) return true;
  return esVisible(campo, respuestasDeAmbito(campo, ctx, refPasajero));
}

function esValorAgotado(campo: CampoDef, valor: Respuesta, agotadas?: Record<string, boolean>): boolean {
  if (!agotadas) return false;
  if (campo.tipo === 'select' && typeof valor === 'string') {
    return agotadas[`${campo.id}:${valor}`] === true;
  }
  if (campo.tipo === 'multiselect' && Array.isArray(valor)) {
    return valor.some((v) => typeof v === 'string' && agotadas[`${campo.id}:${v}`] === true);
  }
  return false;
}

function esMultiploDe(valor: number, paso: number): boolean {
  if (paso === 0) return true;
  const cociente = valor / paso;
  return Math.abs(cociente - Math.round(cociente)) < 1e-9;
}

function esFechaIso(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [anio, mes, dia] = iso.split('-').map((n) => Number.parseInt(n, 10));
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function esValorVacio(valor: Respuesta, tipo: string): boolean {
  if (valor === null) return true;
  switch (tipo) {
    case 'text':
    case 'textarea':
    case 'select':
    case 'date':
      return typeof valor === 'string' && valor.trim() === '';
    case 'multiselect':
      return Array.isArray(valor) && valor.length === 0;
    case 'checkbox':
    case 'number':
    case 'extra':
      return false;
    default:
      return esVacio(valor);
  }
}

export function validarCampo(
  campo: CampoDef,
  valorOriginal: Respuesta,
  opcionesAgotadas: Record<string, boolean>,
): { ok: boolean; mensaje?: string } {
  // Respuestas heredadas: el sabor del desayuno era multiselect y quedó
  // guardado como array. Al pasar a `select` se acepta el primer valor.
  const valor: Respuesta =
    campo.tipo === 'select' && Array.isArray(valorOriginal) ? (valorOriginal[0] ?? null) : valorOriginal;
  if (!TIPOS_SOPORTADOS.has(campo.tipo)) {
    return campo.obligatorio
      ? { ok: false, mensaje: 'Hay una pregunta que no se puede mostrar. Contáctanos' }
      : { ok: true };
  }
  if (esValorAgotado(campo, valor, opcionesAgotadas)) {
    return { ok: false, mensaje: 'Esta opción se agotó. Elige otra' };
  }
  if (esValorVacio(valor, campo.tipo)) {
    if (!campo.obligatorio) return { ok: true };
    return { ok: false, mensaje: 'Esta pregunta es obligatoria' };
  }

  switch (campo.tipo) {
    case 'text':
    case 'textarea': {
      if (typeof valor !== 'string') return { ok: false, mensaje: 'Escribe una respuesta de texto' };
      const max = campo.max_length ?? (campo.tipo === 'text' ? LONGITUD_TEXTO : LONGITUD_TEXTAREA);
      if (valor.length > max) return { ok: false, mensaje: `Escribe máximo ${max} caracteres` };
      return { ok: true };
    }
    case 'select': {
      if (typeof valor !== 'string') return { ok: false, mensaje: 'Elige una de las opciones disponibles' };
      const opciones = campo.opciones ?? [];
      if (!opciones.some((opcion) => opcion.valor === valor)) {
        return { ok: false, mensaje: 'Elige una de las opciones disponibles' };
      }
      return { ok: true };
    }
    case 'multiselect': {
      if (!Array.isArray(valor)) return { ok: false, mensaje: 'Elige una o varias opciones de la lista' };
      const valores = valor.filter((v): v is string => typeof v === 'string');
      if (valores.length !== valor.length) return { ok: false, mensaje: 'Elige una o varias opciones de la lista' };
      if (new Set(valores).size !== valores.length) return { ok: false, mensaje: 'No repitas la misma opción' };
      const opciones = campo.opciones ?? [];
      if (valores.some((v) => !opciones.some((opcion) => opcion.valor === v))) {
        return { ok: false, mensaje: 'Elige solo opciones de la lista' };
      }
      return { ok: true };
    }
    case 'checkbox': {
      if (typeof valor !== 'boolean') return { ok: false, mensaje: 'Indica sí o no' };
      return { ok: true };
    }
    case 'number': {
      if (typeof valor !== 'number' || !Number.isFinite(valor)) {
        return { ok: false, mensaje: 'Escribe un número válido, por ejemplo 2' };
      }
      if (campo.min !== undefined && valor < campo.min) {
        return { ok: false, mensaje: `El valor no puede ser menor que ${campo.min}` };
      }
      if (campo.max !== undefined && valor > campo.max) {
        return { ok: false, mensaje: `El valor no puede ser mayor que ${campo.max}` };
      }
      if (campo.step !== undefined && !esMultiploDe(valor, campo.step)) {
        return { ok: false, mensaje: `El valor debe ir en pasos de ${campo.step}` };
      }
      return { ok: true };
    }
    case 'date': {
      if (typeof valor !== 'string' || !esFechaIso(valor)) {
        return { ok: false, mensaje: 'Escribe una fecha válida, por ejemplo 2026-12-14' };
      }
      return { ok: true };
    }
    case 'extra': {
      if (typeof valor !== 'number' || !Number.isInteger(valor)) {
        return { ok: false, mensaje: 'Escribe una cantidad válida, por ejemplo 1' };
      }
      if (valor < 0) return { ok: false, mensaje: 'La cantidad no puede ser menos de 0' };
      if (campo.cantidad_max !== undefined && valor > campo.cantidad_max) {
        return { ok: false, mensaje: `La cantidad máxima es ${campo.cantidad_max}` };
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

export interface ErrorFormulario {
  campo: string;
  pasajero_ref?: string;
  mensaje: string;
}

export function validarFormulario(ctx: ContextoFormulario): { ok: boolean; errores: ErrorFormulario[] } {
  const errores: ErrorFormulario[] = [];
  const porId = new Map(ctx.campos.map((campo) => [campo.id, campo]));
  const agotadas = ctx.agotadas ?? {};

  for (const campo of ctx.campos) {
    if (!TIPOS_SOPORTADOS.has(campo.tipo)) {
      if (campo.obligatorio) {
        errores.push({ campo: campo.id, mensaje: 'Hay una pregunta que no se puede mostrar. Contáctanos' });
      }
      continue;
    }

    if (campo.alcance === 'por_reserva') {
      if (!visibleEnContexto(campo, ctx, undefined, porId)) continue;
      const porPasajero = campo.permite_por_pasajero
        ? Object.keys(ctx.categorias).filter((ref) => ctx.porPasajero[ref]?.[campo.id] !== undefined)
        : [];
      if (porPasajero.length > 0) {
        for (const ref of porPasajero) {
          const valor = ctx.porPasajero[ref]?.[campo.id] ?? null;
          const resultado = validarCampo(campo, valor, agotadas);
          if (!resultado.ok && resultado.mensaje) {
            errores.push({ campo: campo.id, pasajero_ref: ref, mensaje: resultado.mensaje });
          }
        }
        continue;
      }
      const resultado = validarCampo(campo, ctx.globales[campo.id] ?? null, agotadas);
      if (!resultado.ok && resultado.mensaje) {
        errores.push({ campo: campo.id, mensaje: resultado.mensaje });
      }
      continue;
    }

    for (const [ref, categoria] of Object.entries(ctx.categorias)) {
      if (!campoAplicaA(campo, categoria)) continue;
      if (!visibleEnContexto(campo, ctx, ref, porId)) continue;
      const valor = ctx.porPasajero[ref]?.[campo.id] ?? null;
      const resultado = validarCampo(campo, valor, agotadas);
      if (!resultado.ok && resultado.mensaje) {
        errores.push({ campo: campo.id, pasajero_ref: ref, mensaje: resultado.mensaje });
      }
    }
  }

  return { ok: errores.length === 0, errores };
}

/** Detalle de error con formato RFC 7807 + detalles por campo. */
export function errorValidacion(detalles: { campo: string; mensaje: string }[], titulo = 'Revisa los datos marcados antes de continuar.') {
  return DomainError.validacion(titulo, detalles.map((d) => ({ campo: d.campo, codigo: 'VALIDACION', mensaje: d.mensaje })));
}
