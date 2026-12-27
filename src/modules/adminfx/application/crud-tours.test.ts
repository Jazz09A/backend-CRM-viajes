import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Tour } from '../../../database/entities';
import { DomainError } from '../../../common/errors';
import { CrudToursUC } from './crud-tours';
import { CatalogoAdminOpsFake } from './testing/fakes';

const tourDe = (p: Partial<Tour>): Tour => ({ version: 1, cenas: [], ...p }) as Tour;

describe('CrudToursUC', () => {
  it('detalle: 404 si no existe', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudToursUC(ops);
    await assert.rejects(() => uc.detalle('x'), (e: unknown) => (e as DomainError).status === 404);
  });

  it('detalle: compone tour+fechas+tarifas+form_versiones', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.tours.push(tourDe({ id: 't1', nombre: 'Altai' }));
    ops.fechas.push({ id: 'f1', tour_id: 't1' } as never);
    ops.tarifas.push({ id: 'tar1', fecha_tour_id: 'f1', categoria: 'adulto', precio_usd: '100' } as never);
    const uc = new CrudToursUC(ops);
    const r = await uc.detalle('t1');
    assert.equal((r.tour as { id: string }).id, 't1');
    assert.equal(r.tarifas.length, 1);
    assert.deepEqual(ops.llamadas.map((l) => l.op), ['fechasConCupos', 'precargarTours', 'tourFe']);
  });

  it('guardar (crear): borrador con defaults, valida unidad_precio', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudToursUC(ops);
    const r = await uc.guardar(null, { nombre: 'Nuevo' });
    assert.equal(ops.tours[0].estado, 'borrador');
    assert.equal(ops.tours[0].tipo, 'full_day');
    assert.equal((r as { id: string }).id, 'tour-1');
    await assert.rejects(
      () => uc.guardar(null, { unidad_precio: 'zzz' }),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('guardar (crear): cenas + full_day → 422', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudToursUC(ops);
    await assert.rejects(
      () => uc.guardar(null, { tipo: 'full_day', cenas: [{ titulo: 'cena 1' }] }),
      (e: unknown) => (e as DomainError).status === 422,
    );
  });

  it('guardar (editar): incrementa version y mergea solo campos presentes', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.tours.push(tourDe({ id: 't1', nombre: 'Viejo', tipo: 'multi_dia', cenas: [{ dia: 1 }] as never }));
    const uc = new CrudToursUC(ops);
    await uc.guardar('t1', { nombre: 'Nuevo' });
    assert.equal(ops.tours[0].nombre, 'Nuevo');
    assert.equal(ops.tours[0].version, 2);
  });

  it('guardar (editar): cenas existentes + cambio a full_day sin tocar cenas → mensaje quita-cenas', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.tours.push(tourDe({ id: 't1', tipo: 'multi_dia', cenas: [{ dia: 1 }] as never }));
    const uc = new CrudToursUC(ops);
    await assert.rejects(
      () => uc.guardar('t1', { tipo: 'full_day' }),
      (e: unknown) => {
        const err = e as DomainError;
        return err.status === 422 && String(err.message).includes('Quita las cenas');
      },
    );
  });

  it('cambiarEstado: propaga bloqueos del svc como {ok:false}', async () => {
    const ops = new CatalogoAdminOpsFake();
    ops.errorCambiarEstado = { response: { detalles: [{ mensaje: 'Falta términos' }, { mensaje: 'Falta precio' }] } };
    const uc = new CrudToursUC(ops);
    const r = await uc.cambiarEstado('t1', 'activo', 'u1');
    assert.deepEqual(r, { ok: false, bloqueos: ['Falta términos', 'Falta precio'] });
  });

  it('guardarFormulario: ids duplicados → bloqueante; borrador se actualiza y limpia cache', async () => {
    const ops = new CatalogoAdminOpsFake();
    const uc = new CrudToursUC(ops);
    const dup = await uc.guardarFormulario('t1', {
      definicion: { campos: [{ id: 'a' }, { id: 'a' }] },
    });
    assert.ok((dup.errores as { nivel: string }[]).some((e) => e.nivel === 'bloqueante'));
    assert.equal(ops.versionesForm.length, 0);

    ops.versionesForm.push({ id: 'fv-0', tour_id: 't1', version: 2, estado: 'borrador', definicion: {} } as never);
    const r = await uc.guardarFormulario('t1', { definicion: { campos: [{ id: 'a', label: 'A' }] } });
    assert.deepEqual(r.errores, []);
    assert.equal(ops.versionesForm.length, 1);
    assert.equal((ops.versionesForm[0].definicion as { campos: unknown[] }).campos.length, 1);
    assert.equal(ops.cacheLimpios, 1);
  });
});
