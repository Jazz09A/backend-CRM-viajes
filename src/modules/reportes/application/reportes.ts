import type { ReportesRepository } from './ports';

const LIMITE_PROXIMAS = 30;

export class ReportesUC {
  constructor(private readonly repo: ReportesRepository) {}

  async dashboard() {
    const [reservasPorEstado, porConfirmar, proximasFechas] = await Promise.all([
      this.repo.reservasPorEstado(),
      this.repo.conteoPorEstado('pendiente_pago'),
      this.repo.proximasFechas(LIMITE_PROXIMAS),
    ]);
    return {
      reservas_por_estado: reservasPorEstado,
      por_confirmar: porConfirmar,
      proximas_fechas: proximasFechas,
    };
  }

  ocupacion(rango: { desde?: string; hasta?: string }) {
    return this.repo.ocupacion(rango);
  }
}
