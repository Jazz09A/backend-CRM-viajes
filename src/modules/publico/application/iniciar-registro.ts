import { randomUUID } from 'crypto';
import { DomainError } from '../../../common/errors';
import type { Reloj } from '../../../common/reloj';
import type { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import type { ReservaRepository } from '../../reservas/application/ports';

export interface IniciarRegistroBody {
  acepta_aviso_privacidad?: boolean;
}

export interface IniciarRegistroResultado {
  reserva_id: string;
  ya_iniciada: boolean;
}

export class IniciarRegistroUC {
  constructor(
    private readonly repo: ReservaRepository,
    private readonly stateMachine: ReservaStateMachine,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar(token: string, body: IniciarRegistroBody): Promise<IniciarRegistroResultado> {
    const { reserva, enlace } = await this.stateMachine.resolverPorToken(token);
    if (reserva.estado !== 'enlace_creado') {
      return { reserva_id: reserva.id, ya_iniciada: true };
    }
    if (body.acepta_aviso_privacidad !== true) {
      throw DomainError.validacion('Necesitamos que aceptes el aviso de privacidad para continuar.', [
        { campo: 'acepta_aviso_privacidad', codigo: 'VALIDACION', mensaje: 'Marca la casilla para continuar.' },
      ]);
    }
    reserva.aviso_privacidad_en = this.reloj.ahora();
    reserva.aviso_privacidad_version = 'v1';
    await this.repo.guardarReserva(reserva);
    enlace.usado_en = this.reloj.ahora();
    if (enlace.estado === 'vigente') enlace.estado = 'usado';
    await this.repo.guardarEnlace(enlace);
    await this.stateMachine.transicionar(reserva.id, 'iniciar_registro', { tipo: 'cliente' });

    // Titular placeholder (las pantallas lo esperan desde el inicio).
    const existe = await this.repo.buscarTitular(reserva.id);
    if (!existe) {
      await this.repo.crearPasajero({
        reserva_id: reserva.id,
        orden: 0,
        es_titular: true,
        ref_cliente: randomUUID(),
        nombre: '',
        tipo_doc: 'V',
        categoria: 'adulto',
        respuestas: {},
      });
    }
    return { reserva_id: reserva.id, ya_iniciada: false };
  }
}
