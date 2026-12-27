import { DomainError } from '../../../common/errors';
import type { EstadoFecha, FechaTour, Tarifa } from '../../../database/entities';
import { CATEGORIA_A_BE, tarifaPublica } from '../../serializacion/serializers';
import type { CatalogoAdminOps } from './ports';

export class CrudFechasUC {
  constructor(private readonly ops: CatalogoAdminOps) {}

  /** Crea varias salidas con sus tarifas (fechas explícitas o recurrentes). */
  async masivo(tourId: string, body: Record<string, unknown>) {
    const resultado = await this.ops.fechasMasivoCatalogo(tourId, body);
    const fechas = await this.ops.fechasConCupos(resultado.fechas);
    return {
      fechas,
      creadas: resultado.creadas,
      actualizadas: resultado.actualizadas,
      tarifas_creadas: resultado.tarifas_creadas,
    };
  }

  async listar(tourId: string) {
    const fechas = await this.ops.fechasDeTour(tourId);
    return this.ops.fechasConCupos(fechas);
  }

  async listarTodas() {
    const fechas = await this.ops.fechasTodas();
    return this.ops.fechasConCupos(fechas);
  }

  async guardar(body: Record<string, unknown>, usuarioId: string) {
    const tourId = String(body.tour_id ?? '');
    const id = body.id ? String(body.id) : null;
    const estadoDeseado = (body.estado ? String(body.estado) : null) as EstadoFecha | null;
    let unidadDeseada: FechaTour['unidad_precio'] | null = null;
    if (body.unidad_precio !== undefined && body.unidad_precio !== null) {
      const valor = String(body.unidad_precio);
      if (!['por_persona', 'por_pareja'].includes(valor)) {
        throw DomainError.validacion('La unidad de precio debe ser por_persona o por_pareja');
      }
      unidadDeseada = valor as FechaTour['unidad_precio'];
    }

    let fecha: FechaTour;
    if (id) {
      const actual = await this.ops.buscarFecha(id);
      if (!actual) throw DomainError.noEncontrado('Fecha');
      if (body.fecha_salida !== undefined) actual.fecha_salida = String(body.fecha_salida);
      if (body.hora_salida !== undefined) actual.hora_salida = String(body.hora_salida);
      if (body.cupos_total !== undefined) {
        const cupos = Number(body.cupos_total);
        const ocupado = actual.cupos_retenidos + actual.cupos_vendidos;
        if (cupos < ocupado) {
          throw DomainError.validacion('cupos_total no puede ser menor que lo ocupado', [
            { campo: 'cupos_total', codigo: 'CUPO_MENOR_A_OCUPADO', mensaje: `Mínimo ${ocupado}` },
          ]);
        }
        actual.cupos_total = cupos;
      }
      if (body.corte_venta_horas !== undefined) actual.corte_venta_horas = Number(body.corte_venta_horas);
      if (unidadDeseada) actual.unidad_precio = unidadDeseada;
      actual.version += 1;
      fecha = await this.ops.guardarFechaEntidad(actual);
    } else {
      const tour = await this.ops.buscarTour(tourId);
      if (!tour) throw DomainError.noEncontrado('Tour');
      const fechaSalida = String(body.fecha_salida ?? '');
      const duplicada = await this.buscarPorFecha(tourId, fechaSalida);
      if (duplicada) {
        throw DomainError.validacion('Ya existe una salida para esa fecha', [
          { campo: 'fecha_salida', codigo: 'FECHA_DUPLICADA', mensaje: 'Edita la salida existente' },
        ]);
      }
      fecha = await this.ops.crearFechaEntidad({
        tour_id: tourId,
        fecha_salida: fechaSalida,
        hora_salida: String(body.hora_salida ?? '08:00'),
        cupos_total: Number(body.cupos_total ?? 20),
        corte_venta_horas: Number(body.corte_venta_horas ?? 12),
        unidad_precio: unidadDeseada ?? tour.unidad_precio,
        estado: 'borrador',
      } as Partial<FechaTour>);
    }

    // Sin tarifas la salida no puede publicarse: se copia la matriz del tour.
    const nTarifas = await this.ops.contarTarifas(fecha.id);
    if (nTarifas === 0) await this.ops.copiarMatrizTarifas(fecha.tour_id, fecha.id);

    if (estadoDeseado && estadoDeseado !== fecha.estado) {
      const accion = this.accionEstadoFecha(fecha.estado, estadoDeseado);
      await this.ops.cambiarEstadoFechaSvc(
        fecha.id,
        accion,
        usuarioId,
        typeof body.motivo === 'string' ? body.motivo : undefined,
      );
      fecha = await this.ops.buscarFechaOrFail(fecha.id);
    }
    return this.ops.fechaFe(fecha);
  }

  private async buscarPorFecha(tourId: string, fechaSalida: string): Promise<FechaTour | null> {
    const todas = await this.ops.fechasDeTour(tourId);
    return todas.find((f) => String(f.fecha_salida) === fechaSalida) ?? null;
  }

  async publicar(id: string, usuarioId: string) {
    const fecha = await this.ops.buscarFecha(id);
    if (!fecha) throw DomainError.noEncontrado('Fecha');
    const nTarifas = await this.ops.contarTarifas(id);
    if (nTarifas === 0) await this.ops.copiarMatrizTarifas(fecha.tour_id, id);
    await this.ops.cambiarEstadoFechaSvc(id, 'publicar', usuarioId);
    return { ok: true };
  }

  /** Transiciones alcanzables desde el guardado de salida (cancelar va por su flujo con confirmación). */
  private accionEstadoFecha(actual: EstadoFecha, deseada: EstadoFecha): 'publicar' | 'cerrar' | 'reabrir' {
    const accion = (
      {
        borrador: { publicada: 'publicar' },
        publicada: { cerrada: 'cerrar' },
        cerrada: { publicada: 'reabrir' },
      } as Partial<Record<EstadoFecha, Partial<Record<EstadoFecha, 'publicar' | 'cerrar' | 'reabrir'>>>>
    )[actual]?.[deseada];
    if (!accion) {
      throw DomainError.transicionInvalida(`No se puede pasar una salida de ${actual} a ${deseada}`);
    }
    return accion;
  }

  async cerrar(id: string, body: { expirar_pendientes: boolean; motivo?: string }, usuarioId: string) {
    await this.ops.cambiarEstadoFechaSvc(id, 'cerrar', usuarioId, body.motivo);
    return { ok: true };
  }

  async cancelar(id: string, body: { motivo: string; confirmacion: string }, usuarioId: string) {
    if (body.confirmacion !== 'CANCELAR') {
      throw DomainError.validacion('La confirmación no coincide', [{ campo: 'confirmacion', codigo: 'CONFIRMACION', mensaje: 'Escribe CANCELAR para confirmar' }]);
    }
    await this.ops.cambiarEstadoFechaSvc(id, 'cancelar', usuarioId, body.motivo);
    return { tarea_id: `cancelacion_${id}_${Date.now()}` };
  }

  async sobrecupo(id: string, body: { cupos_extra: number; motivo: string; codigo_totp?: string }, usuarioId: string) {
    await this.ops.sobrecupoSvc(id, { cantidad: body.cupos_extra, motivo: body.motivo }, usuarioId);
    return { ok: true };
  }

  async guardarTarifa(body: Record<string, unknown>) {
    const id = body.id ? String(body.id) : null;
    const individual = body.precio_individual_usd;
    const datos = {
      fecha_tour_id: String(body.fecha_tour_id ?? ''),
      categoria: CATEGORIA_A_BE(String(body.categoria ?? 'Adulto')),
      edad_min: Number(body.edad_min ?? 0),
      edad_max: Number(body.edad_max ?? 120),
      precio_usd: Number(body.precio_usd ?? 0).toFixed(2),
      precio_individual_usd:
        individual === undefined || individual === null || !Number.isFinite(Number(individual))
          ? null
          : Number(individual).toFixed(2),
    };
    if (id) {
      const t = await this.ops.buscarTarifa(id);
      if (!t) throw DomainError.noEncontrado('Tarifa');
      Object.assign(t, datos);
      await this.ops.guardarTarifaEntidad(t);
      return tarifaPublica(t);
    }
    const t = await this.ops.crearTarifaEntidad(datos as Partial<Tarifa>);
    return tarifaPublica(t);
  }

  async eliminarTarifa(id: string) {
    await this.ops.eliminarTarifaEntidad(id);
    return { ok: true };
  }
}
