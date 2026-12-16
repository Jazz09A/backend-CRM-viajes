import { Inject, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { OutboxEvento } from '../../../database/entities';
import { RELOJ, type Reloj } from '../../../common/reloj';
import type { HandleTx, OutboxPort } from '../application/ports';

@Injectable()
export class TypeOrmOutboxPublisher implements OutboxPort {
  constructor(@Inject(RELOJ) private readonly reloj: Reloj) {}

  async publicar(tx: HandleTx, tipo: string, payload: Record<string, unknown>) {
    const em = tx as EntityManager;
    await em.save(OutboxEvento, {
      tipo,
      payload,
      estado: 'pendiente',
      intentos: 0,
      proximo_intento: this.reloj.ahora(),
      creado_en: this.reloj.ahora(),
    } as OutboxEvento);
  }
}
