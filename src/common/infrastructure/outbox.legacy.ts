import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { filas, ph } from '../sql.util';
import type { OutboxEventoPendiente, OutboxOps } from '../outbox.port';

/** Camino legacy (SQL crudo pre-CA-316) activo mientras `CA_OUTBOX_PORT` está apagado. */
@Injectable()
export class OutboxLegacy implements OutboxOps {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private get driver() {
    return this.ds.options.type as string;
  }

  async encolar(tipo: string, payload: Record<string, unknown>) {
    const d = this.driver;
    await this.ds.query(
      `INSERT INTO outbox_evento (tipo, payload, estado, intentos, proximo_intento, creado_en)
       VALUES (${ph(d, 0)}, ${ph(d, 1)}, 'pendiente', 0, ${ph(d, 2)}, ${ph(d, 3)})`,
      [tipo, JSON.stringify(payload), new Date().toISOString(), new Date().toISOString()],
    );
  }

  async pendientes(limite: number) {
    const d = this.driver;
    return filas<OutboxEventoPendiente>(
      d,
      await this.ds.query(
        `SELECT id, tipo, payload, intentos FROM outbox_evento
         WHERE estado IN ('pendiente','fallido') AND proximo_intento <= ${ph(d, 0)}
         ORDER BY id LIMIT ${ph(d, 1)}`,
        [new Date().toISOString(), limite],
      ),
    );
  }

  async marcarProcesado(id: number) {
    const d = this.driver;
    await this.ds.query(
      `UPDATE outbox_evento SET estado = ${ph(d, 0)} WHERE id = ${ph(d, 1)}`,
      ['procesado', id],
    );
  }

  async marcarReintento(id: number, proximoIso: string) {
    const d = this.driver;
    await this.ds.query(
      `UPDATE outbox_evento SET intentos = intentos + 1, estado = ${ph(d, 0)}, proximo_intento = ${ph(d, 1)} WHERE id = ${ph(d, 2)}`,
      ['pendiente', proximoIso, id],
    );
  }
}
