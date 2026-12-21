import type { Cliente } from '../../../database/entities';

export const CLIENTE_GW = 'CLIENTE_GW';
export const PUBLICO_ARCHIVO_GW = 'PUBLICO_ARCHIVO_GW';
export const CORREO_ESTADO = 'CORREO_ESTADO';
export const VOUCHER_GW = 'VOUCHER_GW';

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
