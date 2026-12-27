export const REPORTES_REPO = 'REPORTES_REPO';

export interface EstadoConteoRow {
  estado: string;
  n: string | number;
}

export interface OcupacionFechaRow {
  fecha_salida: string;
  cupos_total: number;
  cupos_vendidos: number;
  cupos_retenidos: number;
}

export interface OcupacionRow {
  id: string;
  fecha_salida: string;
  hora_salida: string;
  tour: string;
  cupos_total: number;
  cupos_vendidos: number;
  cupos_retenidos: number;
  sobrecupo_autorizado: number;
}

/** Lecturas agregadas del dashboard y reportes (spec 6.7). */
export interface ReportesRepository {
  reservasPorEstado(): Promise<EstadoConteoRow[]>;
  conteoPorEstado(estado: string): Promise<number>;
  proximasFechas(limite: number): Promise<OcupacionFechaRow[]>;
  ocupacion(rango: { desde?: string; hasta?: string }): Promise<OcupacionRow[]>;
}
