/** Puerto de log interno: la presentación registra sin conocer la persistencia. */
export type NivelAppLog = 'error' | 'warn';

export interface EntradaAppLog {
  nivel: NivelAppLog;
  status_code?: number | null;
  codigo?: string | null;
  mensaje: string;
  stack?: string | null;
  request_id?: string | null;
  metodo?: string | null;
  ruta?: string | null;
  usuario_id?: string | null;
  ip?: string | null;
}

export interface AuditoriaPort {
  registrar(entrada: EntradaAppLog): Promise<unknown>;
}

export const APP_LOG = 'APP_LOG';
