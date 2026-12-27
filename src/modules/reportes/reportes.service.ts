import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { filas, ph } from '../../common/sql.util';
import type { AppConfig } from '../../config/configuration';
import { ReportesUC } from './application/reportes';

/** Reportes y dashboard (spec 6.7). Camino legacy + dispatch por flag CA_REPORTES_REPO. */
@Injectable()
export class ReportesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly uc: ReportesUC,
  ) {}

  private get driver() {
    return this.ds.options.type as string;
  }

  private get reportesRepoActivo() {
    return Boolean(this.config.get('caFlags', { infer: true })?.REPORTES_REPO);
  }

  async dashboard() {
    if (this.reportesRepoActivo) return this.uc.dashboard();
    const reservasPorEstado = await this.ds.query(
      `SELECT estado, COUNT(*) AS n FROM reserva GROUP BY estado`,
    );
    const porConfirmar = await this.ds.query(
      `SELECT COUNT(*) AS n FROM reserva WHERE estado = 'pendiente_pago'`,
    );
    const ocupacion = await this.ds.query(
      `SELECT ft.fecha_salida, ft.cupos_total, ft.cupos_vendidos, ft.cupos_retenidos
       FROM fecha_tour ft WHERE ft.estado = 'publicada' ORDER BY ft.fecha_salida LIMIT 30`,
    );
    return {
      reservas_por_estado: filas(this.driver, reservasPorEstado),
      por_confirmar: Number(filas<{ n: string | number }>(this.driver, porConfirmar)[0]?.n ?? 0),
      proximas_fechas: filas(this.driver, ocupacion),
    };
  }

  ocupacion(desde?: string, hasta?: string) {
    if (this.reportesRepoActivo) return this.uc.ocupacion({ desde, hasta });
    const valores: string[] = [];
    let sql = `SELECT ft.id, ft.fecha_salida, ft.hora_salida, t.nombre AS tour,
                      ft.cupos_total, ft.cupos_vendidos, ft.cupos_retenidos, ft.sobrecupo_autorizado
               FROM fecha_tour ft JOIN tour t ON t.id = ft.tour_id
               WHERE ft.estado = 'publicada'`;
    if (desde) { sql += ` AND ft.fecha_salida >= ${ph(this.driver, valores.length)}`; valores.push(desde); }
    if (hasta) { sql += ` AND ft.fecha_salida <= ${ph(this.driver, valores.length)}`; valores.push(hasta); }
    sql += ` ORDER BY ft.fecha_salida`;
    return this.ds.query(sql, valores);
  }
}
