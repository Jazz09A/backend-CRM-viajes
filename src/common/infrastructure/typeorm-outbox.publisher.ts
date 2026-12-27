import { Inject, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { RELOJ, type Reloj } from '../reloj';
import { filas, ph } from '../sql.util';
import type { HandleTx, OutboxEventoPendiente, OutboxPort } from '../outbox.port';

@Injectable()
export class TypeOrmOutboxPublisher implements OutboxPort {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Inject(RELOJ) private readonly reloj: Reloj,
  ) {}

  private get driver() {
    return this.ds.options.type as string;
  }

  async publicar(tx: HandleTx, tipo: string, payload: Record<string, unknown>) {
    const em = tx as EntityManager;
    // Por nombre de entidad: common/ no puede importar database/ (ciclo).
    await em.save('OutboxEvento', this.nuevoEvento(tipo, payload));
  }

  encolar(tipo: string, payload: Record<string, unknown>) {
    return this.ds.manager.save('OutboxEvento', this.nuevoEvento(tipo, payload)).then(() => undefined);
  }

  async pendientes(limite: number) {
    const res = await this.ds.query(
      `SELECT id, tipo, payload, intentos FROM outbox_evento
       WHERE estado IN ('pendiente','fallido') AND proximo_intento <= ${ph(this.driver, 0)}
       ORDER BY id LIMIT ${ph(this.driver, 1)}`,
      [this.reloj.ahora().toISOString(), limite],
    );
    return filas<OutboxEventoPendiente>(this.driver, res);
  }

  async marcarProcesado(id: number) {
    await this.ds.query(
      `UPDATE outbox_evento SET estado = ${ph(this.driver, 0)} WHERE id = ${ph(this.driver, 1)}`,
      ['procesado', id],
    );
  }

  async marcarReintento(id: number, proximoIso: string) {
    await this.ds.query(
      `UPDATE outbox_evento SET intentos = intentos + 1, estado = ${ph(this.driver, 0)}, proximo_intento = ${ph(this.driver, 1)} WHERE id = ${ph(this.driver, 2)}`,
      ['pendiente', proximoIso, id],
    );
  }

  private nuevoEvento(tipo: string, payload: Record<string, unknown>) {
    return {
      tipo,
      payload,
      estado: 'pendiente',
      intentos: 0,
      proximo_intento: this.reloj.ahora(),
      creado_en: this.reloj.ahora(),
    };
  }
}
