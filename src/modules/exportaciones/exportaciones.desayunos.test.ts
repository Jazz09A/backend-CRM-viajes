import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { DataSource } from 'typeorm';
import { Workbook } from 'exceljs';
import { v7 as uuidv7 } from 'uuid';
import {
  Exportacion,
  FechaTour,
  Pasajero,
  Reserva,
  Tour,
  TourFormVersion,
  TODAS_ENTIDADES,
} from '../../database/entities';
import { ExportacionesService } from './exportaciones.service';

/**
 * Hoja **Desayunos** de la exportación `cocina`: una fila por pasajero con su
 * sabor de empanada. Las respuestas heredadas (multiselect) se unen con ", "
 * y los valores se traducen a la etiqueta del formulario.
 */
describe('ExportacionesService · hoja Desayunos', () => {
  let ds: DataSource;
  let service: ExportacionesService;
  let fechaId = '';

  type ConHojaDesayunos = {
    hojaDesayunos(wb: Workbook, filtros: Record<string, unknown>): Promise<void>;
  };

  before(async () => {
    ds = new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
      entities: TODAS_ENTIDADES,
      synchronize: true,
    });
    await ds.initialize();
    service = new ExportacionesService(
      ds,
      ds.getRepository(Exportacion),
      {} as never,
      {} as never,
    );

    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({ nombre: 'Morrocoy', tipo: 'full_day', estado: 'activo' }),
    );
    const fecha = await ds.getRepository(FechaTour).save(
      ds.getRepository(FechaTour).create({
        tour_id: tour.id,
        fecha_salida: '2026-12-20',
        hora_salida: '06:00',
        cupos_total: 20,
        estado: 'publicada',
      }),
    );
    fechaId = fecha.id;

    const version = await ds.getRepository(TourFormVersion).save(
      ds.getRepository(TourFormVersion).create({
        tour_id: tour.id,
        version: 1,
        estado: 'publicada',
        hash: 'x',
        definicion: {
          campos: [
            {
              id: 'sabor_desayuno',
              label: 'Sabor de empanada',
              tipo: 'select',
              opciones: [
                { valor: 'cazon', label: 'Cazón' },
                { valor: 'pollo', label: 'Pollo' },
                { valor: 'queso', label: 'Queso' },
              ],
            },
          ],
        },
      }),
    );

    const reserva = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000003',
        codigo: 'VJ-2026-00003',
        fecha_tour_id: fecha.id,
        form_version_id: version.id,
        estado: 'confirmada',
        cupo_estado: 'vendido',
        cupo_pasajeros: 2,
        creada_por: uuidv7(),
        ultima_actividad_en: new Date(),
      }),
    );

    const pasajero = (orden: number, nombre: string, esTitular: boolean, respuestas: Record<string, unknown>) =>
      ds.getRepository(Pasajero).save(
        ds.getRepository(Pasajero).create({
          reserva_id: reserva.id,
          orden,
          nombre,
          es_titular: esTitular,
          categoria: orden === 1 ? 'adulto' : 'nino',
          respuestas,
        }),
      );

    await pasajero(1, 'María Pérez', true, { sabor_desayuno: 'cazon' });
    // Respuesta heredada del formulario multiselect.
    await pasajero(2, 'Luis Pérez', false, { sabor_desayuno: ['pollo', 'queso'] });
    await pasajero(3, 'Sin Desayuno', false, {});

    // Reserva cancelada: no debe aparecer.
    const cancelada = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000004',
        codigo: 'VJ-2026-00004',
        fecha_tour_id: fecha.id,
        form_version_id: version.id,
        estado: 'cancelada',
        cupo_estado: 'liberado',
        cupo_pasajeros: 1,
        creada_por: uuidv7(),
        ultima_actividad_en: new Date(),
      }),
    );
    await ds.getRepository(Pasajero).save(
      ds.getRepository(Pasajero).create({
        reserva_id: cancelada.id,
        orden: 1,
        nombre: 'Cancelada',
        es_titular: true,
        respuestas: { sabor_desayuno: 'cazon' },
      }),
    );
  });

  after(async () => {
    await ds.destroy();
  });

  it('lista una fila por pasajero con el sabor traducido y une los arrays legacy', async () => {
    const wb = new Workbook();
    await (service as unknown as ConHojaDesayunos).hojaDesayunos(wb, { fecha_tour_id: fechaId });

    const ws = wb.getWorksheet('Desayunos');
    assert.ok(ws);
    assert.deepEqual(
      (ws.getRow(1).values as unknown[]).slice(1),
      ['Reserva', 'Titular', 'Pasajero', 'Categoría', 'Sabor de empanada'],
    );

    const filas = [2, 3, 4].map((n) => (ws.getRow(n).values as unknown[]).slice(1));
    assert.deepEqual(filas[0], ['VJ-2026-00003', 'María Pérez', 'María Pérez', 'adulto', 'Cazón']);
    assert.deepEqual(filas[1], ['VJ-2026-00003', 'María Pérez', 'Luis Pérez', 'nino', 'Pollo, Queso']);
    // El pasajero sin respuesta no genera fila.
    assert.deepEqual(filas[2], []);
  });
});
