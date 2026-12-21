import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FechaTour, Reserva, Tour } from '../../../database/entities';
import { RelojFijo } from '../../../common/reloj';
import { DashboardUC } from './dashboard';
import { DashboardFake } from './testing/fakes';

const AHORA = new Date('2026-12-15T10:00:00Z');
const RELOJ = new RelojFijo(AHORA);

const fechaDe = (parcial: Partial<FechaTour>): FechaTour => parcial as FechaTour;
const reservaDe = (parcial: Partial<Reserva>): Reserva => parcial as Reserva;
const tourDe = (parcial: Partial<Tour>): Tour => parcial as Tour;

describe('DashboardUC', () => {
  it('agrega por estado + ocupacion + ingresos + atencion', async () => {
    const gw = new DashboardFake();
    gw.resumen = [
      { estado: 'pendiente_pago', n: 3, min_pendiente: '2026-12-15T09:00:00Z' },
      { estado: 'confirmada', n: 12, min_pendiente: null },
      { estado: 'cancelada', n: 2, min_pendiente: null },
    ];
    gw.fechas = [
      fechaDe({ id: 'f1', tour_id: 't1', fecha_salida: '2027-01-10', hora_salida: '08:00', cupos_vendidos: 10, cupos_retenidos: 2, cupos_total: 30, sobrecupo_autorizado: 5 }),
      fechaDe({ id: 'f2', tour_id: 't2', fecha_salida: '2027-01-20', hora_salida: '09:00', cupos_vendidos: 5, cupos_retenidos: 0, cupos_total: 20 }),
    ];
    gw.tours = [tourDe({ id: 't1', nombre: 'Altai' }), tourDe({ id: 't2', nombre: 'Baikal' })];
    // diciembre 2026 (mes actual): 100+50; noviembre: 80;  dedup por reserva en mes
    gw.pagosAprobados = [
      { reserva_id: 'r1', monto: '100.00', validado_en: '2026-12-10T00:00:00Z' },
      { reserva_id: 'r1', monto: '50.00', validado_en: '2026-12-11T00:00:00Z' },
      { reserva_id: 'r2', monto: '80.00', validado_en: '2026-11-05T00:00:00Z' },
      { reserva_id: 'r3', monto: '20.00', validado_en: '2025-01-01T00:00:00Z' }, // fuera de ventana
    ];
    gw.confirmar = [reservaDe({ id: 'r9', ref_corta: 'ABC123' })];
    gw.expiran = [
      reservaDe({ id: 'r7', ref_corta: 'EXP001', estado: 'en_registro', expira_en: new Date('2026-12-16T00:00:00Z') }),
      reservaDe({ id: 'r8', ref_corta: 'EXP002', estado: 'confirmada', expira_en: new Date('2026-12-16T00:00:00Z') }), // cerrada: fuera
    ];

    const uc = new DashboardUC(gw, RELOJ);
    const r = await uc.ejecutar();

    // reservas_por_estado
    const estados = Object.fromEntries(r.reservas_por_estado.map((e) => [e.estado, e.total]));
    assert.equal(estados['pendiente_pago'], 3);
    assert.equal(estados['confirmada'], 12);

    // ocupacion_proximas
    assert.equal(r.ocupacion_proximas.length, 2);
    assert.equal(r.ocupacion_proximas[0].tour, 'Altai');
    assert.equal(r.ocupacion_proximas[0].total, 35); // 30 + sobrecupo 5
    assert.equal(r.ocupacion_proximas[0].vendidos, 10);

    // por_confirmar + mas_antiguo_min (60 min desde min_pendiente)
    assert.equal(r.por_confirmar[0].total, 3);
    assert.equal(r.por_confirmar[0].mas_antiguo_min, 60);

    // ingresos_mes = solo diciembre = 150
    assert.equal(r.ingresos_mes_usd, '150.00');

    // ventas_por_mes: 12 meses, dic-2026 con 150 y 1 reserva unica
    assert.equal(r.ventas_por_mes.length, 12);
    const dic = r.ventas_por_mes.find((m) => m.mes === '2026-12')!;
    assert.equal(dic.total_usd, '150.00');
    assert.equal(dic.reservas, 1);
    const nov = r.ventas_por_mes.find((m) => m.mes === '2026-11')!;
    assert.equal(nov.total_usd, '80.00');

    // requiere_atencion: 1 confirmar + 1 expirar (confirmada filtrada)
    assert.equal(r.requiere_atencion.length, 2);
    assert.equal(r.requiere_atencion[0].titulo, 'Reserva por confirmar — ABC123');
    assert.equal(r.requiere_atencion[1].titulo, 'Reserva por expirar — EXP001');
  });

  it('sin pendientes: mas_antiguo_min = 0', async () => {
    const gw = new DashboardFake();
    const uc = new DashboardUC(gw, RELOJ);
    const r = await uc.ejecutar();
    assert.equal(r.por_confirmar[0].total, 0);
    assert.equal(r.por_confirmar[0].mas_antiguo_min, 0);
    assert.equal(r.ingresos_mes_usd, '0.00');
    assert.deepEqual(r.ocupacion_proximas, []);
  });
});
