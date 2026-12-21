import type { FechaTour, MetodoPago, Reserva, Tour } from '../../../../database/entities';
import type { DashboardGateway, PagoAprobadoRow, PagoAlta, ReservaAdminOps, RespuestaCrearReserva, ResumenEstadoRow } from '../ports';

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

export class ReservaAdminOpsFake implements ReservaAdminOps {
  reservaBase: Reserva = { id: 'res-1', ref_corta: 'ABC123', version: 1 } as Reserva;
  respuestaBase: RespuestaCrearReserva = {
    reserva: { id: 'res-1', ref_corta: 'ABC123', version: 1 } as Reserva,
    enlace: { url: '/r/tok-1', token: 'tok-1', expira_en: '2027-01-01T00:00:00Z' },
    whatsapp_url: 'https://wa.me/123',
    advertencias: [],
  };
  metodos: MetodoPago[] = [{ id: 'met-1', clave: 'card', activo: true } as MetodoPago];
  llamadas: { op: string; args: unknown[] }[] = [];
  precioRet: Record<string, unknown> = { total_usd: '100.00' };

  crearReservaBase(datos: { fecha_tour_id: string; referencia_interna?: string }, usuarioId: string) {
    this.llamadas.push({ op: 'crearReservaBase', args: [datos, usuarioId] });
    return Promise.resolve(this.respuestaBase);
  }
  guardarPrecio(id: string, body: unknown, usuarioId: string) {
    this.llamadas.push({ op: 'guardarPrecio', args: [id, body, usuarioId] });
    return Promise.resolve(this.precioRet);
  }
  registrarPagoReserva(id: string, pago: PagoAlta, usuarioId: string) {
    this.llamadas.push({ op: 'registrarPagoReserva', args: [id, pago, usuarioId] });
    return Promise.resolve({ ok: true, pago_id: 'pago-1' });
  }
  reservaFe(r: Reserva) {
    this.llamadas.push({ op: 'reservaFe', args: [r] });
    return Promise.resolve({ id: r.id, ref_corta: r.ref_corta });
  }
  buscarReserva(id: string) {
    this.llamadas.push({ op: 'buscarReserva', args: [id] });
    return Promise.resolve({ ...this.reservaBase, id } as Reserva);
  }
  buscarMetodoActivo(clave: string) {
    return Promise.resolve(this.metodos.find((m) => m.clave === clave && m.activo) ?? null);
  }
}
