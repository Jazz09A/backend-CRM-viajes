import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { filas, ph } from '../../../common/sql.util';
import type {
  EstadoConteoRow,
  OcupacionFechaRow,
  OcupacionRow,
  ReportesRepository,
} from '../application/ports';

@Injectable()
export class TypeOrmReportesRepository implements ReportesRepository {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private get driver() {
    return this.ds.options.type as string;
  }

  async reservasPorEstado() {
    const res = await this.ds.query(
      `SELECT estado, COUNT(*) AS n FROM reserva GROUP BY estado`,
    );
    return filas<EstadoConteoRow>(this.driver, res);
  }

  async conteoPorEstado(estado: string) {
    const res = await this.ds.query(
      `SELECT COUNT(*) AS n FROM reserva WHERE estado = ${ph(this.driver, 0)}`,
      [estado],
    );
    return Number(filas<{ n: string | number }>(this.driver, res)[0]?.n ?? 0);
  }

  async proximasFechas(limite: number) {
    const res = await this.ds.query(
      `SELECT ft.fecha_salida, ft.cupos_total, ft.cupos_vendidos, ft.cupos_retenidos
       FROM fecha_tour ft WHERE ft.estado = 'publicada'
       ORDER BY ft.fecha_salida LIMIT ${ph(this.driver, 0)}`,
      [limite],
    );
    return filas<OcupacionFechaRow>(this.driver, res);
  }

  async ocupacion(rango: { desde?: string; hasta?: string }) {
    const valores: string[] = [];
    let sql = `SELECT ft.id, ft.fecha_salida, ft.hora_salida, t.nombre AS tour,
                      ft.cupos_total, ft.cupos_vendidos, ft.cupos_retenidos, ft.sobrecupo_autorizado
               FROM fecha_tour ft JOIN tour t ON t.id = ft.tour_id
               WHERE ft.estado = 'publicada'`;
    if (rango.desde) {
      sql += ` AND ft.fecha_salida >= ${ph(this.driver, valores.length)}`;
      valores.push(rango.desde);
    }
    if (rango.hasta) {
      sql += ` AND ft.fecha_salida <= ${ph(this.driver, valores.length)}`;
      valores.push(rango.hasta);
    }
    sql += ` ORDER BY ft.fecha_salida`;
    const res = await this.ds.query(sql, valores);
    return filas<OcupacionRow>(this.driver, res);
  }
}
