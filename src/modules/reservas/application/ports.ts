import type {
  EnlaceReserva,
  FechaTour,
  Firma,
  Pasajero,
  PlantillaTerminosVersion,
  Reserva,
  ReservaEstadoHistorial,
  TasaCambio,
  Tarifa,
  Tour,
  TourFormVersion,
  Voucher,
} from '../../../database/entities';
import type { ActorTipo } from '../../../database/entities/soporte.entities';
import type { OpcionCupo } from '../../cupos/cupos.service';
import type { HandleTx } from '../../../common/outbox.port';

export const RESERVA_REPO = 'RESERVA_REPO';
export const CUPO_GW = 'CUPO_GW';
export const CONFIG_GW = 'CONFIG_GW';
export const UNIDAD_TRABAJO = 'UNIDAD_TRABAJO';

// Puerto unificado del outbox: definición canónica en common (CA-316).
export { OUTBOX_PORT } from '../../../common/outbox.port';
export type { HandleTx, OutboxPort } from '../../../common/outbox.port';

export interface Actor {
  tipo: ActorTipo;
  id?: string | null;
}

export interface ContextoTransicion {
  requestId?: string;
  motivo?: string;
  datos?: Record<string, unknown>;
}

export interface FiltroListadoReservas {
  fechaTourId?: string;
  estados?: string[];
  estadosPago?: string[];
  q?: string;
}

/** Agregado reserva (reserva + pasajeros + enlaces) y las lecturas de catálogo que consume. */
export interface ReservaRepository {
  buscarReserva(id: string): Promise<Reserva | null>;
  crearReserva(datos: Partial<Reserva>): Promise<Reserva>;
  guardarReserva(reserva: Reserva): Promise<Reserva>;
  listarReservasAdmin(filtro: FiltroListadoReservas): Promise<Reserva[]>;
  listarPasajeros(reservaId: string): Promise<Pasajero[]>;
  buscarTitular(reservaId: string): Promise<Pasajero | null>;
  crearPasajero(datos: Partial<Pasajero>): Promise<Pasajero>;
  guardarPasajero(pasajero: Pasajero): Promise<Pasajero>;
  guardarPasajeros(pasajeros: Pasajero[]): Promise<void>;
  listarTitularesPorDocumentoIdx(documentoIdx: string): Promise<Pasajero[]>;
  listarTarifas(fechaTourId: string): Promise<Tarifa[]>;
  buscarReservaPorCorreoVerificado(reservaIds: string[], correo: string): Promise<Reserva | null>;
  buscarFirmaVigente(reservaId: string): Promise<Firma | null>;
  crearFirma(datos: Partial<Firma>): Promise<Firma>;
  buscarTerminosVersion(id: string): Promise<PlantillaTerminosVersion | null>;
  listarEnlaces(reservaId: string): Promise<EnlaceReserva[]>;
  revocarEnlacesVigentes(reservaId: string, revocadoEn: Date, revocadoPor: string): Promise<void>;
  crearEnlace(datos: Partial<EnlaceReserva>): Promise<EnlaceReserva>;
  buscarEnlacePorHash(hash: string): Promise<EnlaceReserva | null>;
  guardarEnlace(enlace: EnlaceReserva): Promise<EnlaceReserva>;
  buscarFechaTour(id: string): Promise<FechaTour | null>;
  buscarTour(id: string): Promise<Tour | null>;
  buscarFormVersionPublicada(tourId: string): Promise<TourFormVersion | null>;
}

export interface DisponibilidadCupo {
  cupos_total: number;
  sobrecupo_autorizado: number;
  retenidos: number;
  vendidos: number;
  disponible: number;
}

export interface CupoGateway {
  disponibilidad(fechaId: string): Promise<DisponibilidadCupo>;
  retener(
    fechaId: string,
    reservaId: string,
    n: number,
    opciones?: OpcionCupo[],
    tipo?: 'hold' | 'ajuste_hold' | 'venta',
    requestId?: string,
  ): Promise<boolean>;
  liberar(
    fechaId: string,
    reservaId: string,
    n: number,
    opciones?: OpcionCupo[],
    tipo?: 'liberacion' | 'venta_liberada',
    requestId?: string,
    deVendidos?: boolean,
  ): Promise<void>;
  vender(fechaId: string, n: number): Promise<void>;
}

export interface ConfiguracionGateway {
  obtener(clave: string): Promise<unknown>;
  obtenerOpcional(clave: string): Promise<unknown>;
  listar(): Promise<Record<string, unknown>>;
  tasaVigente(): Promise<TasaCambio | null>;
}

/** Escrituras del agregado reserva que solo existen dentro de una transacción. */
export interface ReservaTxRepo {
  buscarBloqueada(id: string): Promise<Reserva | null>;
  guardarReserva(reserva: Reserva): Promise<Reserva>;
  registrarHistorial(datos: Partial<ReservaEstadoHistorial>): Promise<void>;
  invalidarFirmas(reservaId: string, invalidadaEn: Date, motivo: string): Promise<void>;
  revocarEnlaces(reservaId: string, revocadoEn: Date): Promise<void>;
  invalidarVouchers(reservaId: string): Promise<void>;
  crearVoucher(datos: Partial<Voucher>): Promise<Voucher>;
  siguienteCodigo(anio: number): Promise<number>;
}

/** Orquesta la transacción: la regla recibe un repo con alcance de tx y el handle opaco. */
export interface UnidadTrabajo {
  ejecutar<T>(fn: (tx: HandleTx, repo: ReservaTxRepo) => Promise<T>): Promise<T>;
}
