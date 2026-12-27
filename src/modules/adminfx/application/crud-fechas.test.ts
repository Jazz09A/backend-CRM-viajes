import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FechaTour, Tarifa, Tour } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { CrudFechasUC } from './crud-fechas';
import { CatalogoAdminOpsFake } from './testing/fakes';

const fechaDe = (p: Partial<FechaTour>): FechaTour => ({ version: 1, cupos_retenidos: 0, cupos_vendidos: 0, ...p }) as FechaTour;

describe('CrudFechasUC', () => {
  it('guardar (crear): fecha duplicada → 422 FECHA_DUPLICADA', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.tours.push({ id: 't1', unidad_precio: 'por_persona' } as Tour);
    ops.fechas.push(fechaDe({ id: 'f1', tour_id: 't1', fecha_salida: '2027-01-10' }));
    const uc = new CrudFechasUC(ops);
    await assert.rejects(
      () => uc.guardar({ tour_id: 't1', fecha_salida: '2027-01-10' }, 'u1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('guardar (crear): sin tarifas copia la matriz del tour', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.tours.push({ id: 't1', unidad_precio: 'por_pareja' } as Tour);
    const uc = new CrudFechasUC(ops);
    await uc.guardar({ tour_id: 't1', fecha_salida: '2027-02-01' }, 'u1');
    const copia = ops.llamadas.find((l) => l.op === 'copiarMatrizTarifas');
    assert.ok(copia);
    assert.equal(ops.fechas[0].estado, 'borrador');
    assert.equal(ops.fechas[0].unidad_precio, 'por_pareja');
  });

  it('guardar (editar): cupos_total < ocupado → 422 CUPO_MENOR_A_OCUPADO', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.fechas.push(fechaDe({ id: 'f1', tour_id: 't1', cupos_retenidos: 5, cupos_vendidos: 10 }));
    const uc = new CrudFechasUC(ops);
    await assert.rejects(
      () => uc.guardar({ id: 'f1', cupos_total: 10 }, 'u1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('guardar (editar + estado): borrador→publicada llama cambiarEstado y relee', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.fechas.push(fechaDe({ id: 'f1', tour_id: 't1', estado: 'borrador' }));
    ops.tarifas.push({ id: 'tar1', fecha_tour_id: 'f1' } as Tarifa);
    const uc = new CrudFechasUC(ops);
    await uc.guardar({ id: 'f1', estado: 'publicada', motivo: 'ok' }, 'u1');
    const llamada = ops.llamadas.find((l) => l.op === 'cambiarEstadoFechaSvc');
    assert.ok(llamada);
    assert.deepEqual(llamada.args, ['f1', 'publicar', 'u1', 'ok']);
  });

  it('publicar: 404 si no existe; con tarifas no copia matriz', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudFechasUC(ops);
    await assert.rejects(() => uc.publicar('x', 'u1'), (e: unknown) => (e as DomainError).status === 404);
    ops.fechas.push(fechaDe({ id: 'f1', tour_id: 't1', estado: 'borrador' }));
    ops.tarifas.push({ id: 'tar1', fecha_tour_id: 'f1' } as Tarifa);
    const r = await uc.publicar('f1', 'u1');
    assert.deepEqual(r, { ok: true });
    assert.equal(ops.llamadas.find((l) => l.op === 'copiarMatrizTarifas'), undefined);
    assert.deepEqual(ops.llamadas.find((l) => l.op === 'cambiarEstadoFechaSvc')?.args, ['f1', 'publicar', 'u1', undefined]);
  });

  it('cancelar: confirmacion incorrecta → 422; correcta → tarea_id', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudFechasUC(ops);
    await assert.rejects(
      () => uc.cancelar('f1', { motivo: 'm', confirmacion: 'x' }, 'u1'),
      (e: unknown) => (e as DomainError).status === 422,
    );
    const r = await uc.cancelar('f1', { motivo: 'm', confirmacion: 'CANCELAR' }, 'u1');
    assert.match(r.tarea_id, /^cancelacion_f1_\d+$/);
    assert.deepEqual(ops.llamadas.find((l) => l.op === 'cambiarEstadoFechaSvc')?.args, ['f1', 'cancelar', 'u1', 'm']);
  });

  it('guardarTarifa: crear y editar', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudFechasUC(ops);
    const creada = await uc.guardarTarifa({ fecha_tour_id: 'f1', categoria: 'Adulto', precio_usd: '50' });
    assert.equal(ops.tarifas.length, 1);
    assert.equal(ops.tarifas[0].precio_usd, '50.00');
    assert.equal(ops.tarifas[0].categoria, 'adulto');
    assert.ok((creada as { id: string }).id);

    await uc.guardarTarifa({ id: ops.tarifas[0].id, precio_usd: '60', fecha_tour_id: 'f1', categoria: 'Niño' });
    assert.equal(ops.tarifas[0].precio_usd, '60.00');
    await assert.rejects(() => uc.guardarTarifa({ id: 'zzz' }), (e: unknown) => (e as DomainError).status === 404);
  });

  it('eliminarTarifa: borra y responde ok', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.tarifas.push({ id: 'tar1', fecha_tour_id: 'f1' } as Tarifa);
    const uc = new CrudFechasUC(ops);
    const r = await uc.eliminarTarifa('tar1');
    assert.deepEqual(r, { ok: true });
    assert.equal(ops.tarifas.length, 0);
  });
});
