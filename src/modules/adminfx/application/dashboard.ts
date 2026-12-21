import type { Reloj } from '../../../common/reloj';
import type { DashboardGateway } from './ports';

const num = (v: unknown) => Number(v ?? 0);

export class DashboardUC {
  constructor(
    private readonly gw: DashboardGateway,
    private readonly reloj: Reloj,
  ) {}

  async ejecutar() {
    const ahora = this.reloj.ahora();
    const inicioMes = new Date(ahora.getFullYear(), ahora.getMonth(), 1);
    const inicio12 = new Date(ahora.getFullYear(), ahora.getMonth() - 11, 1);
    const limiteExpira = new Date(ahora.getTime() + 24 * 3600 * 1000).toISOString();

    const [resumenRows, fechas, pagos12, porExpirar] = await Promise.all([
      this.gw.resumenPorEstado(),
      this.gw.fechasPublicadas(),
      this.gw.pagosAprobadosDesde(inicio12.toISOString()),
      this.gw.porExpirar(limiteExpira, 5),
    ]);

    const porEstado = new Map<string, number>();
    let pendientesTotal = 0;
    let minPendiente: string | Date | null = null;
    for (const row of resumenRows) {
      porEstado.set(row.estado, num(row.n));
      if (row.estado === 'pendiente_pago') {
        pendientesTotal = num(row.n);
        minPendiente = row.min_pendiente;
      }
    }

    const proximas = fechas.slice(0, 6);
    const tourIds = [...new Set(proximas.map((f) => f.tour_id))];
    const toursRows = await this.gw.toursPorIds(tourIds);
    const tourPorId = new Map(toursRows.map((t) => [t.id, t.nombre]));
    const ocupacion = proximas.map((f) => ({
      fecha_tour_id: f.id,
      tour: tourPorId.get(f.tour_id) ?? 'Tour',
      fecha: f.fecha_salida,
      hora: f.hora_salida,
      vendidos: f.cupos_vendidos,
      retenidos: f.cupos_retenidos,
      total: f.cupos_total + (f.sobrecupo_autorizado ?? 0),
    }));

    // Reservas firmadas que esperan que la agencia las confirme (ya no existe
    // la cola de pagos por validar).
    const masAntiguo = minPendiente
      ? Math.max(0, Math.round((ahora.getTime() - new Date(minPendiente).getTime()) / 60000))
      : 0;

    const inicioMesTime = inicioMes.getTime();
    let ingresos = 0;
    const porMes = new Map<string, { total_usd: number; reservas: Set<string> }>();
    for (const p of pagos12) {
      const cuando = p.validado_en ? new Date(p.validado_en) : null;
      if (!cuando || Number.isNaN(cuando.getTime())) continue;
      const monto = num(p.monto);
      if (cuando.getTime() >= inicioMesTime) ingresos += monto;
      const mes = `${cuando.getFullYear()}-${String(cuando.getMonth() + 1).padStart(2, '0')}`;
      const actual = porMes.get(mes) ?? { total_usd: 0, reservas: new Set<string>() };
      actual.total_usd += monto;
      actual.reservas.add(p.reserva_id);
      porMes.set(mes, actual);
    }
    const ventas_por_mes: { mes: string; total_usd: string; reservas: number }[] = [];
    for (let i = 0; i < 12; i++) {
      const d = new Date(inicio12.getFullYear(), inicio12.getMonth() + i, 1);
      const mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const datos = porMes.get(mes);
      ventas_por_mes.push({
        mes,
        total_usd: (datos?.total_usd ?? 0).toFixed(2),
        reservas: datos?.reservas.size ?? 0,
      });
    }

    const atencion: Record<string, unknown>[] = [];
    const porConfirmarLista = await this.gw.porConfirmar(10);
    for (const r of porConfirmarLista) {
      atencion.push({
        id: r.id,
        tipo: 'reserva',
        titulo: `Reserva por confirmar — ${r.ref_corta}`,
        detalle: 'La reserva está lista para confirmarse (firma registrada).',
        entidad_id: r.id,
        severidad: 'media',
      });
    }
    for (const r of porExpirar) {
      atencion.push({
        id: r.id,
        tipo: 'reserva',
        titulo: `Reserva por expirar — ${r.ref_corta}`,
        detalle: 'El enlace vence pronto sin confirmación de pago.',
        entidad_id: r.id,
        severidad: 'media',
      });
    }

    return {
      reservas_por_estado: [...porEstado.entries()].map(([estado, total]) => ({ estado, total })),
      ocupacion_proximas: ocupacion,
      por_confirmar: [{ total: pendientesTotal, mas_antiguo_min: masAntiguo }],
      ingresos_mes_usd: ingresos.toFixed(2),
      ventas_por_mes,
      requiere_atencion: atencion,
    };
  }
}
