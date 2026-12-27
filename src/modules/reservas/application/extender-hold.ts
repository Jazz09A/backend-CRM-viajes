import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import { detalleReserva } from './detalle-reserva';
import type { ReservaRepository } from './ports';

export class ExtenderHoldUC {
  constructor(
    private readonly repo: ReservaRepository,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(id: string, horas: number, _motivo: string, _usuarioId: string) {
    const reserva = await this.repo.buscarReserva(id);
    if (!reserva) throw DomainError.noEncontrado('Reserva');
    if (reserva.cupo_estado !== 'retenido' || !reserva.expira_en) {
      throw DomainError.transicionInvalida('La reserva no tiene un hold activo');
    }
    const maxHoras = Math.min(horas, 72);
    reserva.expira_en = new Date(this.reloj.ahora().getTime() + maxHoras * 3600 * 1000);
    reserva.version += 1;
    await this.repo.guardarReserva(reserva);
    return detalleReserva(this.repo, id);
  }
}
