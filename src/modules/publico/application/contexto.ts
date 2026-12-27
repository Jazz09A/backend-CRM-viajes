import type {
  CupoOpcion,
  EnlaceReserva,
  FechaTour,
  Firma,
  Pago,
  Pasajero,
  PoliticaCancelacion,
  PuntoSalida,
  Reserva,
  ReservaAjuste,
  ReservaLinea,
  Tarifa,
  TasaCambio,
  Tour,
  TourFormVersion,
  TourPuntoAbordaje,
  Voucher,
} from '../../../database/entities';

export const CONTEXTO_GW = 'CONTEXTO_GW';
export const IDEMPOTENCIA_GW = 'IDEMPOTENCIA_GW';

/** Contexto cargado una vez por request del flujo público. */
export interface ContextoFlujo {
  enlace: EnlaceReserva;
  reserva: Reserva;
  pasajeros: Pasajero[];
  fecha: FechaTour;
  tour: Tour;
  formVersion: TourFormVersion | null;
  tarifas: Tarifa[];
  cupos: CupoOpcion[];
  puntos: PuntoSalida[];
  /** Puntos de abordaje del tour (con su hora propia). */
  puntosTour: TourPuntoAbordaje[];
  firma: Firma | null;
  voucher: Voucher | null;
  pagos: Pago[];
  ajustes: ReservaAjuste[];
  lineas: ReservaLinea[];
  config: Map<string, unknown>;
  politica: PoliticaCancelacion | null;
  tasa: TasaCambio | null;
}

/** Carga transversal del agregado del flujo público (reserva + catálogo + estado). */
export interface ContextoGateway {
  cargar(reservaId: string): Promise<ContextoFlujo>;
}

/** Respuestas idempotentes por (endpoint, reserva, clave). */
export interface IdempotenciaGateway {
  respuesta(claveAmbito: string): Promise<Record<string, unknown> | null>;
  guardar(
    claveAmbito: string,
    reservaId: string,
    endpoint: string,
    respuesta: Record<string, unknown>,
    creadoEn: Date,
  ): Promise<void>;
}
