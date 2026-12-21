import type { FechaTour, Reserva, Tour } from '../../../../database/entities';
import type { DashboardGateway, PagoAprobadoRow, ResumenEstadoRow } from '../ports';

export class DashboardFake implements DashboardGateway {
  resumen: ResumenEstadoRow[] = [];
  fechas: FechaTour[] = [];
  pagosAprobados: PagoAprobadoRow[] = [];
  expiran: Reserva[] = [];
  tours: Tour[] = [];
  confirmar: Reserva[] = [];

  resumenPorEstado() {
    return Promise.resolve(this.resumen);
  }
  fechasPublicadas() {
    return Promise.resolve(this.fechas);
  }
  pagosAprobadosDesde(desdeIso: string) {
    const d = new Date(desdeIso).getTime();
    return Promise.resolve(
      this.pagosAprobados.filter((p) => p.validado_en && new Date(p.validado_en).getTime() >= d),
    );
  }
  porExpirar(limiteIso: string, take: number) {
    const lim = new Date(limiteIso).getTime();
    const cerrados = new Set(['confirmada', 'completada', 'cancelada', 'expirada']);
    return Promise.resolve(
      this.expiran
        .filter((r) => r.expira_en && new Date(r.expira_en).getTime() < lim && !cerrados.has(r.estado))
        .sort((a, b) => new Date(a.expira_en!).getTime() - new Date(b.expira_en!).getTime())
        .slice(0, take),
    );
  }
  toursPorIds(ids: string[]) {
    const s = new Set(ids);
    return Promise.resolve(this.tours.filter((t) => s.has(t.id)));
  }
  porConfirmar(take: number) {
    return Promise.resolve(this.confirmar.slice(0, take));
  }
}
