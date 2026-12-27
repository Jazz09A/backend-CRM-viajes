import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/configuration';
import type { Reserva } from '../../database/entities';
import type { EventoReserva } from './domain/reglas-estado';
import type { Actor, ContextoTransicion } from './application/ports';
import { MotorTransiciones } from './application/motor-transiciones';
import { ReservaStateMachineLegacy } from './infrastructure/reserva-state-machine.legacy';

export type { Actor, ContextoTransicion } from './application/ports';
export type { EventoReserva } from './domain/reglas-estado';

/**
 * Regla de oro (spec 2.1): ningún controlador cambia `reserva.estado`.
 * Punto de entrada estable: despacha entre la implementación legacy y el
 * motor sobre puertos según `CA_SM_RESERVAS` (apagado = legacy).
 */
@Injectable()
export class ReservaStateMachine {
  constructor(
    private readonly legacy: ReservaStateMachineLegacy,
    private readonly motor: MotorTransiciones,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  private impl(): ReservaStateMachineLegacy | MotorTransiciones {
    return this.config.get('caFlags', { infer: true }).SM_RESERVAS
      ? this.motor
      : this.legacy;
  }

  transicionar(
    reservaId: string,
    evento: EventoReserva,
    actor: Actor,
    ctx: ContextoTransicion = {},
  ): Promise<Reserva> {
    return this.impl().transicionar(reservaId, evento, actor, ctx);
  }

  ventanaInactividad(): Promise<Date> {
    return this.impl().ventanaInactividad();
  }

  ajustarHold(reserva: Reserva, total: number, requestId?: string): Promise<void> {
    return this.impl().ajustarHold(reserva, total, requestId);
  }

  crearEnlace(reservaId: string, usuarioId: string, vigenteHoras?: number) {
    return this.impl().crearEnlace(reservaId, usuarioId, vigenteHoras);
  }

  resolverPorToken(token: string) {
    return this.impl().resolverPorToken(token);
  }
}
