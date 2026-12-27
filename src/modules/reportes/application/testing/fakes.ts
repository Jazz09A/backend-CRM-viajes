import type { EstadoConteoRow, OcupacionFechaRow, OcupacionRow, ReportesRepository } from '../ports';

export class ReportesFake implements ReportesRepository {
  porEstado: EstadoConteoRow[] = [];
  conteos = new Map<string, number>();
  proximas: OcupacionFechaRow[] = [];
  ocupacionRows: OcupacionRow[] = [];
  ultimoLimite?: number;
  ultimoRango?: { desde?: string; hasta?: string };

  reservasPorEstado() {
    return Promise.resolve(this.porEstado);
  }

  conteoPorEstado(estado: string) {
    return Promise.resolve(this.conteos.get(estado) ?? 0);
  }

  proximasFechas(limite: number) {
    this.ultimoLimite = limite;
    return Promise.resolve(this.proximas.slice(0, limite));
  }

  ocupacion(rango: { desde?: string; hasta?: string }) {
    this.ultimoRango = rango;
    return Promise.resolve(this.ocupacionRows);
  }
}
