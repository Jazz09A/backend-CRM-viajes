import type { FechaTour, MetodoPago, Reserva, Tour } from '../../../database/entities';

export const DASHBOARD_GW = 'DASHBOARD_GW';
export const RESERVA_ADMIN_OPS = 'RESERVA_ADMIN_OPS';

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

export interface PagoAlta {
  metodo_clave: string;
  monto: string;
  moneda?: string;
  fecha_pago?: string;
  referencia?: string;
  nota?: string;
}

export interface RespuestaCrearReserva {
  reserva: Reserva;
  enlace?: string | { url?: string; token?: string; expira_en?: string };
  whatsapp_url?: string;
  advertencias?: string[];
}

/** Ops pesadas del alta admin: delegadas al service para no duplicar lógica. */
export interface ReservaAdminOps {
  crearReservaBase(
    datos: { fecha_tour_id: string; referencia_interna?: string },
    usuarioId: string,
  ): Promise<RespuestaCrearReserva>;
  guardarPrecio(
    id: string,
    body: {
      motivo: string;
      justificacion?: string;
      lineas?: { id?: string; concepto: string; cantidad: number; precio_unit_usd: string }[];
      ajustes?: { id?: string; tipo: 'descuento' | 'recargo'; monto_usd: string; motivo: string }[];
    },
    usuarioId: string,
  ): Promise<Record<string, unknown>>;
  registrarPagoReserva(id: string, pago: PagoAlta, usuarioId: string): Promise<unknown>;
  reservaFe(r: Reserva): Promise<Record<string, unknown>>;
  buscarReserva(id: string): Promise<Reserva | null>;
  buscarMetodoActivo(clave: string): Promise<MetodoPago | null>;
}
