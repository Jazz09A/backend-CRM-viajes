import { createHash } from 'crypto';
import { DomainError } from '../../../common/errors';
import type { Tour, TourFormVersion } from '../../../database/entities';
import { normalizarItinerario } from '../../catalogo/documento';
import { formularioPublico, tarifaPublica } from '../../serializacion/serializers';
import type { CatalogoAdminOps } from './ports';

const iso = (d?: Date | string | null) => (d ? new Date(d).toISOString() : null);

export class CrudToursUC {
  constructor(private readonly ops: CatalogoAdminOps) {}

  async listar(f: Record<string, string | undefined> = {}) {
    const { datos, total, siguiente_cursor } = await this.ops.listarTours(f);
    const preTours = await this.ops.precargarTours(datos);
    const items = await Promise.all(datos.map((t) => this.ops.tourFe(t, preTours)));
    const stats = await this.ops.statsSalidasPorTour(datos.map((t) => t.id));
    for (const item of items) {
      const s = stats.get(String((item as Record<string, unknown>).id)) ?? {
        salidas_total: 0,
        salidas_futuras: 0,
        proxima_salida: null,
      };
      Object.assign(item, s);
    }
    return { items, next_cursor: siguiente_cursor, total };
  }

  async detalle(id: string) {
    const tour = await this.ops.buscarTour(id);
    if (!tour) throw DomainError.noEncontrado('Tour');
    const fechas = await this.ops.fechasDeTour(id);
    const fechasIds = fechas.map((f) => f.id);
    const [fechasFe, preTour, tarifasRows, versiones] = await Promise.all([
      this.ops.fechasConCupos(fechas),
      this.ops.precargarTours([tour]),
      this.ops.tarifasDeFechas(fechasIds),
      this.ops.versionesFormDeTour(id),
    ]);
    const tarifas = tarifasRows.map((t) => tarifaPublica(t));
    const version = preTour.versionesForm.get(id);
    const formulario = version ? formularioPublico(version) : null;
    return {
      tour: await this.ops.tourFe(tour, preTour),
      fechas: fechasFe,
      tarifas,
      formulario,
      form_versiones: versiones.map((v) => formularioPublico(v)),
    };
  }

  async guardar(id: string | null, body: Record<string, unknown>) {
    const datos: Record<string, unknown> = {
      nombre: body.nombre,
      tipo: body.tipo,
      descripcion: body.descripcion,
      itinerario: body.itinerario,
      cenas: body.cenas !== undefined ? normalizarItinerario(body.cenas) : undefined,
      incluye: body.incluye,
      no_incluye: body.no_incluye,
      imagenes: body.imagenes,
    };
    // Campos del documento de tour (catálogo).
    for (const campo of [
      'clave',
      'familia',
      'duracion_dias',
      'duracion_noches',
      'hora_salida',
      'cupos',
      'reserva_usd',
      'unidad_precio',
      'notas',
    ]) {
      if (body[campo] !== undefined) datos[campo] = body[campo];
    }
    if (body.politica_cancelacion_id !== undefined) datos.politica_cancelacion_id = body.politica_cancelacion_id || null;
    if (body.terminos_version_id !== undefined) {
      // El tour referencia la plantilla; el frontend manda la versión.
      const v = body.terminos_version_id
        ? await this.ops.buscarTerminosVersion(String(body.terminos_version_id))
        : null;
      datos.plantilla_terminos_id = v?.plantilla_id ?? null;
    }

    if (datos.unidad_precio !== undefined && !['por_persona', 'por_pareja'].includes(String(datos.unidad_precio))) {
      throw DomainError.validacion('La unidad de precio debe ser por_persona o por_pareja');
    }

    const tourActual = id ? await this.ops.buscarTour(id) : null;
    if (id && !tourActual) throw DomainError.noEncontrado('Tour');

    const tipoEfectivo = (datos.tipo as Tour['tipo'] | undefined) ?? tourActual?.tipo ?? 'full_day';
    const cenasEfectivas = (datos.cenas as unknown[] | undefined) ?? tourActual?.cenas ?? [];
    if (cenasEfectivas.length > 0 && tipoEfectivo === 'full_day') {
      if (
        tourActual &&
        tourActual.tipo !== 'full_day' &&
        datos.tipo !== undefined &&
        datos.tipo === 'full_day' &&
        datos.cenas === undefined
      ) {
        throw DomainError.validacion('Quita las cenas antes de cambiar el tipo de tour');
      }
      throw DomainError.validacion('Las cenas sólo aplican a fines de semana y multi día');
    }

    if (id) {
      const tour = tourActual!;
      Object.assign(tour, Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined)));
      tour.version += 1;
      await this.ops.guardarTourEntidad(tour);
      // Los puntos de abordaje se administran en el catálogo global
      // (`/config/puntos-salida`): `body.puntos_abordaje` se ignora aquí.
      return this.ops.tourFe(tour);
    }
    const tour = await this.ops.crearTourEntidad({
      ...Object.fromEntries(Object.entries(datos).filter(([, v]) => v !== undefined)),
      estado: 'borrador',
      tipo: (datos.tipo as Tour['tipo']) ?? 'full_day',
      nombre: String(datos.nombre ?? 'Nuevo tour'),
      itinerario: (datos.itinerario as unknown[]) ?? [],
      cenas: (datos.cenas as unknown[]) ?? [],
      incluye: (datos.incluye as string[]) ?? [],
      no_incluye: (datos.no_incluye as string[]) ?? [],
      imagenes: (datos.imagenes as string[]) ?? [],
      notas: (datos.notas as string[]) ?? [],
    } as Tour);
    return this.ops.tourFe(tour);
  }

  /**
   * Clona el tour completo (puntos, precios, formulario) vía el documento
   * del catálogo. `body` lleva overrides del documento (nombre, precios,
   * fechas…) y `activar` para activarlo si cumple los requisitos.
   */
  async duplicar(id: string, body: Record<string, unknown>, usuarioId: string) {
    const { activar, ...overrides } = body ?? {};
    const { tour } = await this.ops.duplicarCatalogo(id, overrides, usuarioId);
    await this.ops.auditar({
      ocurrido_en: new Date(),
      actor_tipo: 'usuario',
      usuario_id: usuarioId,
      entidad: 'tour',
      entidad_id: tour.id,
      accion: 'tour.duplicado',
      valor_anterior: null,
      valor_nuevo: { origen_id: id, overrides },
    });
    if (activar === true) {
      await this.ops.cambiarEstadoTourSvc(tour.id, 'activo', usuarioId);
      const activado = await this.ops.buscarTourOrFail(tour.id);
      return this.ops.tourFe(activado);
    }
    return this.ops.tourFe(tour);
  }

  // ── documento de tour (el catálogo como contrato) ──────────────────────

  /** Documento del tour con la forma del catálogo. */
  documento(id: string) {
    return this.ops.documentoCatalogo(id);
  }

  /** Crea o actualiza un tour a partir de su documento. */
  async guardarDocumento(id: string | null, body: Record<string, unknown>, usuarioId: string) {
    const resultado = (await this.ops.guardarDocumentoCatalogo(id, body, usuarioId)) as {
      tour: Tour;
      documento: unknown;
    };
    return { tour: await this.ops.tourFe(resultado.tour), documento: resultado.documento };
  }

  /** Publica el formulario base del tour (punto de salida, almuerzo, alergias). */
  formularioPlantilla(tourId: string, usuarioId: string) {
    return this.ops.formularioPlantillaCatalogo(tourId, usuarioId);
  }

  /** Publica la versión del formulario: crea la n+1 y archiva la anterior. */
  async publicarFormulario(tourId: string, usuarioId: string) {
    const resultado = await this.ops.publicarFormularioSvc(tourId, usuarioId);
    this.ops.limpiarCacheForm();
    return {
      version: resultado.version.version,
      estado: resultado.version.estado,
      impacto: resultado.impacto,
    };
  }

  /** Requisitos de activación: los calcula el servidor. */
  async requisitos(id: string) {
    const requisitos = await this.ops.requisitosSvc(id);
    return { ok: requisitos.every((r) => r.ok), requisitos };
  }

  /** Horarios de recogida de los puntos de este tour. */
  async guardarPuntos(tourId: string, body: { puntos: { clave: string; hora: string; confirmar_hora?: boolean }[] }) {
    await this.ops.guardarPuntosCatalogo(tourId, body.puntos ?? []);
    const tour = await this.ops.buscarTour(tourId);
    if (!tour) throw DomainError.noEncontrado('Tour');
    return this.ops.tourFe(tour);
  }

  /** Exporta todo el catálogo con la forma del JSON de referencia. */
  exportarCatalogo() {
    return this.ops.exportarCatalogoSvc();
  }

  async cambiarEstado(id: string, estado: 'activo' | 'archivado', usuarioId: string) {
    try {
      await this.ops.cambiarEstadoTourSvc(id, estado === 'activo' ? 'activo' : 'archivado', usuarioId);
      return { ok: true, bloqueos: [] as string[] };
    } catch (e) {
      const err = e as { response?: { detalles?: { mensaje?: string }[] }; message?: string };
      const bloqueos = (err.response?.detalles ?? []).map((d) => d.mensaje ?? '').filter(Boolean);
      if (bloqueos.length) return { ok: false, bloqueos };
      throw e;
    }
  }

  async formulario(tourId: string) {
    const fv = await this.ops.ultimasVersionesForm();
    const version = fv.get(tourId);
    // Todas las versiones del tour (para el constructor: historial y comparación).
    const versiones = await this.ops.versionesFormDeTour(tourId);
    return {
      formulario: version ? formularioPublico(version) : null,
      versiones: versiones.map((v) => ({
        id: v.id,
        tour_id: v.tour_id,
        version: v.version,
        estado: v.estado,
        definicion: { campos: ((v.definicion ?? {}) as { campos?: unknown[] }).campos ?? [] },
        publicada_en: iso(v.publicada_en) ?? null,
        autor: v.publicada_por ?? null,
        hash: v.hash,
      })),
    };
  }

  async guardarFormulario(tourId: string, body: { definicion: { campos: Record<string, unknown>[] } }) {
    const campos = body.definicion?.campos ?? [];
    // Validación básica de estructura (la validación de dominio completa corre en el flujo público).
    const ids = new Set<string>();
    const errores: { campo: string; mensaje: string; nivel: 'bloqueante' | 'advertencia' }[] = [];
    for (const c of campos) {
      const id = String(c.id ?? '');
      if (!id) errores.push({ campo: 'campos', mensaje: 'Hay un campo sin id', nivel: 'bloqueante' });
      if (ids.has(id)) errores.push({ campo: id, mensaje: `id duplicado: ${id}`, nivel: 'bloqueante' });
      ids.add(id);
      if (!c.label) errores.push({ campo: id, mensaje: 'Falta la etiqueta', nivel: 'advertencia' });
    }
    if (errores.some((e) => e.nivel === 'bloqueante')) return { errores };
    // Nueva versión borrador (o actualiza la borrador existente).
    const existente = await this.ops.buscarVersionBorrador(tourId);
    const maxVersion = await this.ops.maxVersionForm(tourId);
    const definicion = { campos };
    const hash = createHash('sha256').update(JSON.stringify(definicion)).digest('hex');
    if (existente) {
      existente.definicion = definicion;
      existente.hash = hash;
      existente.actualizado_en = new Date();
      await this.ops.guardarVersionForm(existente);
    } else {
      await this.ops.crearVersionForm({
        tour_id: tourId,
        version: maxVersion + 1,
        estado: 'borrador',
        definicion,
        hash,
      } as Partial<TourFormVersion>);
    }
    this.ops.limpiarCacheForm();
    return { errores: errores.filter((e) => e.nivel === 'advertencia') };
  }
}
