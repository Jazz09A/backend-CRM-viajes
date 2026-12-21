import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import type { ReservaStateMachine } from '../reserva-state-machine';
import { whatsappUrl } from './detalle-reserva';
import type { ReservaRepository } from './ports';

export class RegenerarEnlaceUC {
  constructor(
    private readonly repo: ReservaRepository,
    private readonly stateMachine: Pick<ReservaStateMachine, 'crearEnlace'>,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(id: string, usuarioId: string) {
    const reserva = await this.repo.buscarReserva(id);
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    await this.repo.revocarEnlacesVigentes(id, this.reloj.ahora(), usuarioId);
    const { token } = await this.stateMachine.crearEnlace(id, usuarioId);
    return { enlace: { token, url: `/r/${token}` }, whatsapp_url: whatsappUrl(token, id) };
  }
}
