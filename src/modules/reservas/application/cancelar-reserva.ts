import type { Reserva } from '../../../database/entities';
import type { ReservaStateMachine } from '../reserva-state-machine';
import type { CancelarReservaDto } from '../reservas.dto';

export class CancelarReservaUC {
  constructor(
    private readonly stateMachine: Pick<ReservaStateMachine, 'transicionar'>,
  ) {}

  ejecutar(id: string, dto: CancelarReservaDto, usuarioId: string): Promise<Reserva> {
    return this.stateMachine.transicionar(
      id,
      'cancelar',
      { tipo: 'usuario', id: usuarioId },
      { motivo: dto.motivo, datos: { origen: dto.origen } },
    );
  }
}
