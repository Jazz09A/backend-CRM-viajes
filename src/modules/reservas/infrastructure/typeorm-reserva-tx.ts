import type { EntityManager } from 'typeorm';
import { ph } from '../../../common/sql.util';
import {
  Reserva,
  ReservaEstadoHistorial,
  Voucher,
} from '../../../database/entities';
import type { ReservaTxRepo } from '../application/ports';

/** Repo con alcance de transacción: concentra el SQL crudo de los efectos. */
export class TypeOrmReservaTx implements ReservaTxRepo {
  constructor(
    private readonly em: EntityManager,
    private readonly driver: string,
  ) {}

  buscarBloqueada(id: string) {
    return this.em.findOne(Reserva, {
      where: { id },
      // SQLite no soporta FOR UPDATE; la atomicidad la da la transacción.
      lock: this.driver === 'postgres' ? { mode: 'pessimistic_write' } : undefined,
    });
  }

  guardarReserva(reserva: Reserva) {
    return this.em.save(Reserva, reserva);
  }

  async registrarHistorial(datos: Partial<ReservaEstadoHistorial>) {
    await this.em.save(ReservaEstadoHistorial, datos);
  }

  async invalidarFirmas(reservaId: string, invalidadaEn: Date, motivo: string) {
    const bit = (v: boolean) => (this.driver === 'postgres' ? v : v ? 1 : 0);
    await this.em.query(
      `UPDATE firma SET vigente = ${ph(this.driver, 0)}, invalidada_en = ${ph(this.driver, 1)}, invalidada_motivo = ${ph(this.driver, 2)} WHERE reserva_id = ${ph(this.driver, 3)} AND vigente = ${ph(this.driver, 4)}`,
      [bit(false), invalidadaEn.toISOString(), motivo, reservaId, bit(true)],
    );
  }

  async revocarEnlaces(reservaId: string, revocadoEn: Date) {
    await this.em.query(
      `UPDATE enlace_reserva SET estado = ${ph(this.driver, 0)}, revocado_en = ${ph(this.driver, 1)} WHERE reserva_id = ${ph(this.driver, 2)} AND estado IN (${ph(this.driver, 3)}, ${ph(this.driver, 4)})`,
      ['revocado', revocadoEn.toISOString(), reservaId, 'vigente', 'usado'],
    );
  }

  async invalidarVouchers(reservaId: string) {
    const bit = (v: boolean) => (this.driver === 'postgres' ? v : v ? 1 : 0);
    await this.em.query(
      `UPDATE voucher SET vigente = ${ph(this.driver, 0)}, estado = ${ph(this.driver, 1)} WHERE reserva_id = ${ph(this.driver, 2)} AND vigente = ${ph(this.driver, 3)}`,
      [bit(false), 'invalidado', reservaId, bit(true)],
    );
  }

  crearVoucher(datos: Partial<Voucher>) {
    return this.em.save(Voucher, this.em.create(Voucher, datos));
  }

  /** Contador por año bloqueado dentro de la transacción (D-01). */
  async siguienteCodigo(anio: number) {
    await this.em.query(
      `INSERT INTO contador_codigo (anio, ultimo) VALUES (${ph(this.driver, 0)}, 0)
       ON CONFLICT(anio) DO NOTHING`,
      [anio],
    );
    const res = await this.em.query(
      `UPDATE contador_codigo SET ultimo = ultimo + 1 WHERE anio = ${ph(this.driver, 0)} RETURNING ultimo`,
      [anio],
    );
    const fila = (Array.isArray(res) ? res[0] : res) as { ultimo?: number } | undefined;
    const ultimo = Array.isArray(fila) ? fila[0]?.ultimo : fila?.ultimo;
    return typeof ultimo === 'number' ? ultimo : Number(ultimo ?? 1);
  }
}
