import type { FechaTour, Reserva, Tour } from '../../../database/entities';

export const DASHBOARD_GW = 'DASHBOARD_GW';

export interface ResumenEstadoRow {
  estado: string;
  n: string | number;
  min_pendiente: string | Date | null;
}

export interface PagoAprobadoRow {
  reserva_id: string;
  monto: string | number;
  validado_en: string | Date | null;
}

/** Lecturas del panel principal (reservas/fechas/pagos/tours). */
export interface DashboardGateway {
  resumenPorEstado(): Promise<ResumenEstadoRow[]>;
  fechasPublicadas(): Promise<FechaTour[]>;
  pagosAprobadosDesde(desdeIso: string): Promise<PagoAprobadoRow[]>;
  porExpirar(limiteIso: string, take: number): Promise<Reserva[]>;
  toursPorIds(ids: string[]): Promise<Tour[]>;
  porConfirmar(take: number): Promise<Reserva[]>;
}
