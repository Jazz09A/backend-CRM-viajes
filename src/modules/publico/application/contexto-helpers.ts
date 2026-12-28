import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import { descifrarONull } from '../../../common/datos-sensibles';
import type { Pasajero, Reserva } from '../../../database/entities';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import type { ConfiguracionGateway, ReservaRepository } from '../../reservas/application/ports';
import type { ContextoFlujo } from './contexto';
import {
  type CampoDef,
  type Respuesta,
  edadEn,
  esCampoComida,
  esCampoPuntoSalida,
  horaLegible,
} from '../../reservas/domain/tipos';
import { asignarRolesCobro, calcularPrecioAdministrado, categoriaPorEdad } from '../../reservas/domain/precio';
import { CATEGORIA_A_FE, pasajeroPublico } from '../../serializacion/serializers';

const ESTADOS_CERRADOS = new Set(['cancelada', 'expirada', 'completada']);

export function validarAbierta(reserva: Reserva) {
  if (ESTADOS_CERRADOS.has(reserva.estado)) {
    throw new DomainError(409, 'RESERVA_CERRADA', 'Esta reserva ya está cerrada.');
  }
}

export function validarVersion(reserva: Reserva, version?: number) {
  if (typeof version === 'number' && version !== reserva.version) {
    throw new DomainError(409, 'VERSION_DESACTUALIZADA', 'Se actualizó en otro dispositivo. Revisamos tus datos.');
  }
}

export async function validarHold(
  reserva: Reserva,
  sm: ReservaStateMachine,
  config: ConfiguracionGateway,
  reloj: Reloj,
) {
  if (!reserva.expira_en) return;
  if (reserva.estado_pago === 'reportado' || reserva.estado === 'pago_en_verificacion') return;
  if (new Date(reserva.expira_en).getTime() < reloj.ahora().getTime() && reserva.estado !== 'confirmada') {
    // Expira la reserva y libera el hold (el cliente ve P-12).
    try {
      await sm.transicionar(reserva.id, 'expirar', { tipo: 'sistema' });
    } catch {
      // Si el estado no admite expiración, igual respondemos vencido.
    }
    const whatsapp = (await config.obtener('whatsapp_agencia')) as string | null;
    throw DomainError.reservaExpirada(whatsapp ?? undefined);
  }
}

/**
 * Refresca la ventana de inactividad (actividad del cliente): cada paso que
 * guarda mantiene vivo el hold del cupo tomado al iniciar el registro.
 */
export async function tocarInactividad(reserva: Reserva, sm: ReservaStateMachine): Promise<void> {
  if (reserva.estado === 'en_registro') {
    reserva.expira_en = await sm.ventanaInactividad();
  }
}

export function fechaSalida(ctx: ContextoFlujo): string {
  return ctx.fecha.fecha_salida;
}

export function categoriaDe(p: Pasajero, ctx: ContextoFlujo): string {
  const nac = descifrarONull(p.fecha_nacimiento_enc);
  const cat = categoriaPorEdad(
    ctx.tarifas.map((t) => ({ categoria: CATEGORIA_A_FE(t.categoria), edad_min: t.edad_min, edad_max: t.edad_max })),
    fechaSalida(ctx),
    nac,
  );
  return cat ?? 'Adulto';
}

/**
 * Datos mínimos de cada pasajero para que la reserva pueda avanzar. Se
 * corre en todas las compuertas del flujo (no sólo al completar el paso de
 * acompañantes): un pasajero agregado después queda como borrador
 * autoguardado y no debe llegar a la confirmación.
 */
export function validarPasajerosCompletos(
  ctx: ContextoFlujo,
): { campo: string; pasajero_ref?: string; mensaje: string }[] {
  const detalles: { campo: string; pasajero_ref?: string; mensaje: string }[] = [];
  const politicaDoc = String(ctx.config.get('documento_menores') ?? 'opcional');
  for (const p of ctx.pasajeros) {
    const ref = p.ref_cliente ?? p.id;
    if (!p.nombre) {
      detalles.push({ campo: 'nombre', pasajero_ref: ref, mensaje: 'Escribe el nombre del pasajero.' });
    }
    // Política: cada pasajero viaja con su documento de identidad fotografiado.
    if (!p.documento_imagen_id) {
      detalles.push({
        campo: 'documento_imagen',
        pasajero_ref: ref,
        mensaje: 'Sube la foto del documento de identidad.',
      });
    }
    const fn = descifrarONull(p.fecha_nacimiento_enc);
    const edad = fn ? edadEn(fn, fechaSalida(ctx)) : null;
    const esMenor = (edad ?? 99) < 18;
    if (!fn) {
      detalles.push({ campo: 'fecha_nacimiento', pasajero_ref: ref, mensaje: 'Escribe la fecha de nacimiento.' });
    } else if (!esMenor || politicaDoc === 'obligatorio') {
      if (!descifrarONull(p.documento_enc)) {
        detalles.push({ campo: 'documento', pasajero_ref: ref, mensaje: 'Escribe el número de documento.' });
      }
    }
  }
  return detalles;
}

export function respuestasPorPasajero(ctx: ContextoFlujo): Record<string, Record<string, Respuesta>> {
  const out: Record<string, Record<string, Respuesta>> = {};
  for (const p of ctx.pasajeros) {
    out[p.ref_cliente ?? p.id] = (p.respuestas ?? {}) as Record<string, Respuesta>;
  }
  return out;
}

export function categoriasPorPasajero(ctx: ContextoFlujo): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of ctx.pasajeros) {
    out[p.ref_cliente ?? p.id] = CATEGORIA_A_FE(p.categoria) || categoriaDe(p, ctx);
  }
  return out;
}

export function globalesDe(ctx: ContextoFlujo): Record<string, Respuesta> {
  return (ctx.reserva.respuestas_globales ?? {}) as Record<string, Respuesta>;
}

export function camposFormulario(ctx: ContextoFlujo): CampoDef[] {
  const def = (ctx.formVersion?.definicion ?? {}) as Record<string, unknown>;
  // Los campos `extra` (toldos y demás cargos) ya no se piden al cliente:
  // los gestiona la agencia en el precio administrado.
  let campos = (((def.campos as CampoDef[]) ?? []) as CampoDef[]).filter((c) => c.tipo !== 'extra');
  // Selección de comida: deshabilitada por bandera global (sin borrarla).
  if (ctx.config.get('comidas_deshabilitadas') !== false) {
    campos = campos.filter((c) => !esCampoComida(c));
  }
  // Punto de salida: las opciones vienen del catálogo global en cada render.
  // Los `seleccionable` entran al selector y, por cada ciudad sin puntos
  // elegibles, se añade una opción de ciudad (punto único real o pseudo
  // «punto por confirmar»); los puntos de referencia van en `puntos_referencia`.
  return campos.map((c) =>
    esCampoPuntoSalida(c)
      ? { ...c, opciones: opcionesPuntos(ctx), puntos_referencia: puntosReferencia(ctx) }
      : c,
  );
}

function opcionesPuntos(ctx: ContextoFlujo): CampoDef['opciones'] {
  const conOrden: { opcion: { valor: string; label: string }; orden: number }[] = ctx.puntos
    .filter((p) => p.activo && p.seleccionable !== false)
    .map((p) => ({
      opcion: { valor: p.clave, label: `${p.nombre}, ${horaLegible(p.hora)}` },
      orden: p.orden ?? 0,
    }));
  // Ciudades sin puntos elegibles se ofrecen a nivel ciudad:
  // - Un solo punto de referencia (p. ej. Guatire → kiosco): la opción usa
  //   la clave real del punto y muestra su nombre.
  // - Varios puntos (p. ej. Caracas): pseudo-opción «punto por confirmar»;
  //   el punto definitivo se coordina después por WhatsApp y los puntos
  //   reales siguen en `puntos_referencia` como sugerencia.
  for (const { ciudad, puntos } of ciudadesSinElegibles(ctx)) {
    const orden = Math.min(...puntos.map((p) => p.orden ?? 0));
    if (puntos.length === 1) {
      const p = puntos[0];
      conOrden.push({
        opcion: { valor: p.clave, label: `${ciudad} — ${p.nombre}` },
        orden,
      });
    } else {
      conOrden.push({
        opcion: { valor: slugCiudad(ciudad), label: `${ciudad} — punto por confirmar` },
        orden,
      });
    }
  }
  // El orden del catálogo manda: la pseudo-opción de ciudad ocupa la
  // posición de su primer punto (Guatire sigue antes que Guarenas).
  return conOrden.sort((a, b) => a.orden - b.orden).map((e) => e.opcion);
}

/**
 * Ciudades que tienen puntos de referencia activos pero **ningún** punto
 * elegible: el cliente elige la ciudad y el punto se resuelve solo
 * (uno solo) o se confirma después (varios).
 */
function ciudadesSinElegibles(ctx: ContextoFlujo): { ciudad: string; puntos: ContextoFlujo['puntos'] }[] {
  const porCiudad = new Map<string, ContextoFlujo['puntos']>();
  for (const p of ctx.puntos) {
    if (!p.activo) continue;
    const ciudad = (p.ciudad ?? '').trim();
    if (!ciudad) continue;
    const clave = ciudad.toLowerCase();
    const lista = porCiudad.get(clave) ?? [];
    lista.push(p);
    porCiudad.set(clave, lista);
  }
  const resultado: { ciudad: string; puntos: ContextoFlujo['puntos'] }[] = [];
  for (const lista of porCiudad.values()) {
    const elegibles = lista.filter((p) => p.seleccionable !== false);
    const referencia = lista.filter((p) => p.seleccionable === false);
    if (elegibles.length === 0 && referencia.length > 0) {
      resultado.push({ ciudad: lista[0].ciudad!.trim(), puntos: referencia });
    }
  }
  return resultado;
}

/** Clave de la pseudo-opción de ciudad (`Caracas` → `caracas`). */
function slugCiudad(ciudad: string): string {
  return ciudad
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Puntos activos que el cliente NO puede elegir, agrupados por ciudad.
 * El formulario los muestra en un bloque informativo aparte (los de
 * Caracas se confirman después por el grupo de viaje / WhatsApp).
 * El punto único que respalda una pseudo-opción de ciudad no se repite
 * aquí: ya es elegible a través de esa opción.
 */
function puntosReferencia(ctx: ContextoFlujo): NonNullable<CampoDef['puntos_referencia']> {
  const respaldados = new Set(
    ciudadesSinElegibles(ctx)
      .filter((g) => g.puntos.length === 1)
      .map((g) => g.puntos[0].clave),
  );
  const grupos = new Map<string, { clave: string; nombre: string; hora: string; referencia: string | null }[]>();
  for (const p of ctx.puntos) {
    if (!p.activo || p.seleccionable !== false || respaldados.has(p.clave)) continue;
    const ciudad = (p.ciudad ?? '').trim() || 'Otros puntos';
    const lista = grupos.get(ciudad) ?? [];
    lista.push({ clave: p.clave, nombre: p.nombre, hora: horaLegible(p.hora), referencia: p.referencia ?? null });
    grupos.set(ciudad, lista);
  }
  return [...grupos.entries()].map(([ciudad, puntos]) => ({ ciudad, puntos }));
}

/** Total pagado aprobado (los pagos del contexto ya vienen de esta reserva). */
function totalPagado(ctx: ContextoFlujo): string {
  const cents = ctx.pagos
    .filter((p) => p.estado === 'aprobado')
    .reduce((s, p) => s + Math.round(Number(p.monto_usd_equivalente) * 100), 0);
  return (cents / 100).toFixed(2);
}

/** Roles de cobro persistidos: null limpia valores obsoletos. */
async function persistirRolesCobro(
  repo: ReservaRepository,
  pasajeros: Pasajero[],
  roles: ({ rol_cobro: 'pareja' | 'individual'; pareja_grupo: number | null } | null)[],
) {
  const cambios: Pasajero[] = [];
  for (let i = 0; i < pasajeros.length; i++) {
    const rol = roles[i];
    const p = pasajeros[i];
    const rolNuevo = rol?.rol_cobro ?? null;
    const grupoNuevo = rol?.pareja_grupo ?? null;
    if ((p.rol_cobro ?? null) !== rolNuevo || (p.pareja_grupo ?? null) !== grupoNuevo) {
      p.rol_cobro = rolNuevo;
      p.pareja_grupo = grupoNuevo;
      cambios.push(p);
    }
  }
  if (cambios.length) await repo.guardarPasajeros(cambios);
}

/**
 * Cálculo interno del precio administrado. Devuelve el detalle completo
 * para `confirmarResumen`; `resumen()` lo recorta antes de responder.
 */
export async function construirResumen(
  ctx: ContextoFlujo,
  repo: ReservaRepository,
): Promise<Record<string, unknown>> {
  const globales = globalesDe(ctx);
  const categorias = ctx.pasajeros.map((p) => CATEGORIA_A_FE(p.categoria) || categoriaDe(p, ctx));
  const unidad = ctx.fecha.unidad_precio ?? 'por_persona';
  const roles = asignarRolesCobro(
    ctx.pasajeros.map((p, i) => ({ categoria: categorias[i] })),
    unidad,
  );
  await persistirRolesCobro(repo, ctx.pasajeros, roles);
  const entrada = {
    pasajeros: ctx.pasajeros.map((p, i) => ({ categoria: categorias[i], ref: p.ref_cliente ?? p.id, etiqueta: p.nombre })),
    tarifas: ctx.tarifas.map((t) => ({
      categoria: CATEGORIA_A_FE(t.categoria),
      precio_usd: String(t.precio_usd),
      ...(t.precio_individual_usd ? { precio_individual_usd: String(t.precio_individual_usd) } : {}),
    })),
    unidad_precio: unidad,
    lineas: ctx.lineas.map((l) => ({
      concepto: l.concepto,
      cantidad: l.cantidad,
      precio_unit_usd: String(l.precio_unit_usd),
    })),
    ajustes: ctx.ajustes
      .filter((a) => !a.anulado_en)
      .map((a) => ({ tipo: a.tipo, monto_usd: String(a.monto_usd), motivo: a.motivo })),
    saldoPrevio: totalPagado(ctx),
  };
  const calculo = calcularPrecioAdministrado(entrada);
  const tasaVigente = ctx.tasa ? String(ctx.tasa.tasa) : null;
  const totalBs = tasaVigente ? (Number(calculo.total_usd) * Number(tasaVigente)).toFixed(2) : null;
  const capacidad = ctx.fecha.cupos_total + (ctx.fecha.sobrecupo_autorizado ?? 0);
  const cuposRestantes = Math.max(0, capacidad - ctx.fecha.cupos_vendidos - ctx.fecha.cupos_retenidos);

  return {
    pasajeros: ctx.pasajeros.map((p) => {
      const pub = pasajeroPublico(p, fechaSalida(ctx), ctx.tarifas.map((t) => ({ categoria: CATEGORIA_A_FE(t.categoria), edad_min: t.edad_min, edad_max: t.edad_max })));
      const doc = descifrarONull(p.documento_enc);
      return { ...pub, documento_enmascarado: `${pub.tipo_doc}-****${doc.slice(-4)}` };
    }),
    respuestas_globales: globales,
    lineas: calculo.lineas,
    subtotal_usd: calculo.subtotal_usd,
    adicionales_usd: calculo.adicionales_usd,
    descuento_usd: calculo.descuento_usd,
    total_usd: calculo.total_usd,
    total_bs_estimado: totalBs,
    tasa_vigente: tasaVigente,
    saldo_usd: calculo.saldo_usd,
    unidad_precio: unidad,
    estado_pago: ctx.reserva.estado_pago,
    ...(ctx.reserva.requiere_accion_motivo ? { requiere_accion: ctx.reserva.requiere_accion_motivo } : {}),
    cupos_restantes: cuposRestantes,
    _calculo: calculo,
  };
}

/** Cupos por opción: cuenta pasajeros efectivos por (campo, valor). */
export function calcularOpcionesHold(ctx: ContextoFlujo): { campo_id: string; valor: string; n: number }[] {
  const campos = camposFormulario(ctx);
  const porRef = respuestasPorPasajero(ctx);
  const globales = globalesDe(ctx);
  const mapa = new Map<string, number>();
  for (const cupo of ctx.cupos) {
    const campo = campos.find((c) => c.id === cupo.campo_id);
    let n = 0;
    if (campo?.alcance === 'por_pasajero') {
      for (const p of ctx.pasajeros) {
        const ref = p.ref_cliente ?? p.id;
        const resp = porRef[ref] ?? {};
        const efectivo = resp[cupo.campo_id] ?? (campo.permite_por_pasajero ? globales[cupo.campo_id] : undefined);
        const valores = Array.isArray(efectivo) ? efectivo : [efectivo];
        if (valores.includes(cupo.valor)) n += 1;
      }
    } else {
      const g = globales[cupo.campo_id];
      const valores = Array.isArray(g) ? g : [g];
      if (valores.includes(cupo.valor)) n = ctx.pasajeros.length;
      else {
        // Valores por pasajero que sobreescriben el global.
        let cuenta = 0;
        for (const p of ctx.pasajeros) {
          const ref = p.ref_cliente ?? p.id;
          const propio = porRef[ref]?.[cupo.campo_id];
          const efectivo = propio !== undefined ? propio : g;
          const vals = Array.isArray(efectivo) ? efectivo : [efectivo];
          if (vals.includes(cupo.valor)) cuenta += 1;
        }
        n = cuenta;
      }
    }
    if (n > 0) mapa.set(`${cupo.campo_id}:${cupo.valor}`, n);
  }
  return [...mapa.entries()].map(([k, n]) => {
    const [campo_id, valor] = k.split(':');
    return { campo_id, valor, n };
  });
}
