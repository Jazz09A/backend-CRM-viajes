import type { EstadoReserva } from './tipos';

export type EventoReserva =
  | 'iniciar_registro'
  | 'guardar_paso'
  | 'confirmar_resumen'
  | 'reabrir_edicion'
  | 'firmar'
  | 'cancelar'
  | 'expirar'
  | 'reactivar'
  | 'completar'
  | 'confirmar_pago';

interface ReglaEstado {
  desde: EstadoReserva[];
  hacia: EstadoReserva;
}

/** Transiciones válidas (spec 2.1); los efectos viven en ReservaStateMachine. */
export const REGLAS_ESTADO: Record<EventoReserva, ReglaEstado> = {
  iniciar_registro: { desde: ['enlace_creado'], hacia: 'en_registro' },
  guardar_paso: { desde: ['en_registro'], hacia: 'en_registro' },
  confirmar_resumen: { desde: ['en_registro'], hacia: 'pendiente_firma' },
  reabrir_edicion: { desde: ['pendiente_firma', 'pendiente_pago'], hacia: 'en_registro' },
  firmar: { desde: ['pendiente_firma'], hacia: 'confirmada' },
  confirmar_pago: { desde: ['pendiente_pago'], hacia: 'confirmada' },
  cancelar: {
    desde: ['enlace_creado', 'en_registro', 'pendiente_firma', 'pendiente_pago', 'confirmada'],
    hacia: 'cancelada',
  },
  expirar: {
    desde: ['enlace_creado', 'en_registro', 'pendiente_firma', 'pendiente_pago'],
    hacia: 'expirada',
  },
  reactivar: { desde: ['expirada'], hacia: 'enlace_creado' },
  completar: { desde: ['confirmada'], hacia: 'completada' },
};

const EVENTOS: ReadonlySet<string> = new Set(Object.keys(REGLAS_ESTADO));

export function esEvento(x: string): x is EventoReserva {
  return EVENTOS.has(x);
}

export function puedeTransicionar(desde: EstadoReserva, evento: EventoReserva): boolean {
  return REGLAS_ESTADO[evento].desde.includes(desde);
}

export function estadoDestino(evento: EventoReserva): EstadoReserva {
  return REGLAS_ESTADO[evento].hacia;
}
