/** Handle opaco de la transacción en curso: lo produce y lo consume el adaptador (hoy EntityManager). */
export type HandleTx = unknown;

/** Evento outbox pendiente tal como lo lee el worker (payload JSON sin parsear). */
export interface OutboxEventoPendiente {
  id: number;
  tipo: string;
  payload: string;
  intentos: number;
}

/** Encolado fuera de tx + consumo por el worker. */
export interface OutboxOps {
  encolar(tipo: string, payload: Record<string, unknown>): Promise<void>;
  pendientes(limite: number): Promise<OutboxEventoPendiente[]>;
  marcarProcesado(id: number): Promise<void>;
  marcarReintento(id: number, proximoIso: string): Promise<void>;
}

/** Puerto único del outbox transaccional (spec 2). */
export interface OutboxPort extends OutboxOps {
  publicar(tx: HandleTx, tipo: string, payload: Record<string, unknown>): Promise<void>;
}

export const OUTBOX_PORT = 'OUTBOX_PORT';
