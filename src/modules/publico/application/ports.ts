import type { Cliente, MetodoPago, Pago } from '../../../database/entities';

export const CLIENTE_GW = 'CLIENTE_GW';
export const PUBLICO_ARCHIVO_GW = 'PUBLICO_ARCHIVO_GW';
export const CORREO_ESTADO = 'CORREO_ESTADO';
export const VOUCHER_GW = 'VOUCHER_GW';
export const PAGO_GW = 'PAGO_GW';

/** Tabla `cliente` (dedup por `documento_idx`, clave del agregado cross-reserva). */
export interface ClienteGateway {
  buscarPorDocIdx(docIdx: string): Promise<Cliente | null>;
  crear(datos: Partial<Cliente>): Cliente;
  guardar(cliente: Cliente): Promise<Cliente>;
}

/** Storage privado de archivos del flujo público (fotos de documento). */
export interface ArchivoGateway {
  sha256De(archivoId: string): Promise<string | null>;
  /** Sube el binario y devuelve el `archivo_id` persistido. */
  subir(
    buffer: Buffer,
    nombre: string,
    mime: string,
    proposito: string,
    reservaId: string,
  ): Promise<string>;
}

/** Sólo lectura del flag de correo (el UC no envía, sólo consulta). */
export interface CorreoEstado {
  readonly habilitado: boolean;
}

/** Disparo asíncrono del voucher tras la firma (outbox/jobs). */
export interface VoucherGateway {
  procesarPendienteEnSegundoPlano(reservaId: string): Promise<void>;
}

/** Pagos reportados por el cliente + catálogo de métodos. */
export interface PagoGateway {
  buscarMetodoActivo(clave: string): Promise<MetodoPago | null>;
  /** Otro pago con mismo método+referencia normalizada en otra reserva (estado != anulado). */
  buscarPagoDuplicado(
    metodoClave: string,
    referenciaNorm: string,
    excluirReservaId: string,
  ): Promise<Pago | null>;
  crearPago(datos: Partial<Pago>): Promise<Pago>;
  recalcularEstadoPago(reservaId: string): Promise<void>;
  /** Comprobante de acuse en segundo plano (mejor esfuerzo). */
  generarComprobanteEnSegundoPlano(pagoId: string): Promise<void>;
}
