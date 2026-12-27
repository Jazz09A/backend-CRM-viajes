export const SALUD_PORT = 'SALUD_PORT';

/** Ping a las dependencias vivas (BD) para el chequeo /ready. */
export interface SaludPort {
  ping(): Promise<void>;
}
