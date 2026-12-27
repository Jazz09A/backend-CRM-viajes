import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ReportesUC } from './reportes';
import { ReportesFake } from './testing/fakes';

describe('ReportesUC', () => {
  it('dashboard devuelve el contrato legacy: reservas_por_estado, por_confirmar, proximas_fechas', async () => {
    const repo = new ReportesFake();
    repo.porEstado = [
      { estado: 'pendiente_pago', n: 3 },
      { estado: 'confirmada', n: '12' },
    ];
    repo.conteos.set('pendiente_pago', 3);
    repo.proximas = [
      { fecha_salida: '2027-01-10', cupos_total: 30, cupos_vendidos: 10, cupos_retenidos: 2 },
    ];

    const r = await new ReportesUC(repo).dashboard();

    assert.deepEqual(r.reservas_por_estado, [
      { estado: 'pendiente_pago', n: 3 },
      { estado: 'confirmada', n: '12' },
    ]);
    assert.equal(r.por_confirmar, 3);
    assert.equal(r.proximas_fechas.length, 1);
    assert.equal(r.proximas_fechas[0].cupos_vendidos, 10);
    assert.equal(repo.ultimoLimite, 30);
  });

  it('dashboard vacío: por_confirmar = 0 y listas vacías', async () => {
    const r = await new ReportesUC(new ReportesFake()).dashboard();
    assert.deepEqual(r.reservas_por_estado, []);
    assert.equal(r.por_confirmar, 0);
    assert.deepEqual(r.proximas_fechas, []);
  });

  it('ocupacion pasa el rango tal cual al repositorio', async () => {
    const repo = new ReportesFake();
    repo.ocupacionRows = [
      {
        id: 'f1', fecha_salida: '2027-01-10', hora_salida: '08:00', tour: 'Altai',
        cupos_total: 30, cupos_vendidos: 10, cupos_retenidos: 2, sobrecupo_autorizado: 5,
      },
    ];

    const uc = new ReportesUC(repo);
    const r = await uc.ocupacion({ desde: '2027-01-01', hasta: '2027-01-31' });

    assert.deepEqual(repo.ultimoRango, { desde: '2027-01-01', hasta: '2027-01-31' });
    assert.equal(r.length, 1);
    assert.equal(r[0].tour, 'Altai');
  });
});
