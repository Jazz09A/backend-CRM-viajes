import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { DataSource } from 'typeorm';
import { Workbook, Worksheet } from 'exceljs';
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
import { cifrarTexto } from '../../common/datos-sensibles';
import { ExportacionesService } from './exportaciones.service';
import { OutboxLegacy } from '../../common/infrastructure/outbox.legacy';

/**
 * Comidas por día en las exportaciones: el manifiesto y la cocina agregan
 * una columna por día y momento («Día 1 · Almuerzo», «Día 2 · Cena»…) en
 * orden de viaje, y el resumen de cocina cuenta por cada una.
 */
describe('ExportacionesService · comidas por día', () => {
  let ds: DataSource;
  let service: ExportacionesService;
  let fechaId = '';

  type ConHojas = {
    hojaManifest(wb: Workbook, filtros: Record<string, unknown>): Promise<void>;
    hojasCocina(wb: Workbook, filtros: Record<string, unknown>): Promise<void>;
  };

  const valoresFila = (ws: Worksheet, n: number) =>
    (ws.getRow(n).values as unknown[]).slice(1);

  const buscarFila = (ws: Worksheet, texto: string) => {
    for (let n = 1; n <= ws.rowCount; n++) {
      if (String(ws.getRow(n).getCell(1).value ?? '') === texto) return n;
    }
    return -1;
  };

  const bloqueResumen = (ws: Worksheet, titulo: string) => {
    const inicio = buscarFila(ws, titulo);
    assert.notEqual(inicio, -1, `no se encontró el bloque ${titulo}`);
    const filas: { opcion: string; cantidad: number; pasajeros: string }[] = [];
    for (let n = inicio + 2; n <= ws.rowCount; n++) {
      const [opcion, cantidad, pasajeros] = valoresFila(ws, n);
      if (opcion === 'Total') break;
      filas.push({ opcion: String(opcion), cantidad: Number(cantidad), pasajeros: String(pasajeros ?? '') });
    }
    return filas;
  };

  const campoDia = (
    momento: 'desayuno' | 'almuerzo' | 'cena',
    dia: number,
    opciones: { valor: string; label: string }[],
  ) => ({
    id: `${momento}_dia_${dia}`,
    label: `${momento === 'desayuno' ? 'Desayuno' : momento === 'almuerzo' ? 'Almuerzo' : 'Cena'} · Día ${dia}`,
    tipo: 'select',
    alcance: 'por_pasajero',
    obligatorio: true,
    grupo: 'comida',
    comida: { momento, dia },
    opciones,
  });

  const DESAYUNO = [
    { valor: 'cazon', label: 'Cazón' },
    { valor: 'pollo', label: 'Pollo' },
  ];
  const ALMUERZO = [
    { valor: 'pescado', label: 'Pescado frito' },
    { valor: 'pollo', label: 'Pollo frito' },
  ];
  const CENA = [
    { valor: 'perros', label: 'Perros calientes' },
    { valor: 'hamburguesas', label: 'Hamburguesas' },
  ];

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
      {} as never,
      new OutboxLegacy(ds),
    );

    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({
        nombre: 'Sucre · Mochima',
        tipo: 'multi_dia',
        estado: 'activo',
      }),
    );
    const fecha = await ds.getRepository(FechaTour).save(
      ds.getRepository(FechaTour).create({
        tour_id: tour.id,
        fecha_salida: '2026-12-18',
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
            campoDia('desayuno', 1, DESAYUNO),
            campoDia('almuerzo', 1, ALMUERZO),
            campoDia('cena', 1, CENA),
            campoDia('desayuno', 2, DESAYUNO),
            campoDia('almuerzo', 2, ALMUERZO),
          ],
        },
      }),
    );

    const reserva = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000020',
        codigo: 'VJ-2026-00020',
        fecha_tour_id: fecha.id,
        form_version_id: version.id,
        estado: 'confirmada',
        cupo_estado: 'vendido',
        cupo_pasajeros: 2,
        respuestas_globales: {},
        creada_por: uuidv7(),
        ultima_actividad_en: new Date(),
      }),
    );

    const pasajero = (
      orden: number,
      nombre: string,
      categoria: 'adulto' | 'nino',
      respuestas: Record<string, unknown>,
    ) =>
      ds.getRepository(Pasajero).save(
        ds.getRepository(Pasajero).create({
          reserva_id: reserva.id,
          orden,
          nombre,
          es_titular: orden === 1,
          categoria,
          tipo_doc: 'V',
          documento_enc: cifrarTexto(`1234567${orden}`),
          fecha_nacimiento_enc: cifrarTexto('1990-01-0' + orden),
          telefono: '+58 412 5550001',
          respuestas,
        }),
      );

    await pasajero(1, 'Ana Ruiz', 'adulto', {
      desayuno_dia_1: 'cazon',
      almuerzo_dia_1: 'pescado',
      cena_dia_1: 'perros',
      desayuno_dia_2: 'pollo',
      almuerzo_dia_2: 'pollo',
    });
    // Sólo eligió el almuerzo del día 2: el resto queda «Sin selección».
    await pasajero(2, 'Beto Díaz', 'nino', {
      almuerzo_dia_2: 'pescado',
    });
  });

  after(async () => {
    await ds.destroy();
  });

  it('el manifiesto agrega una columna por día y momento, en orden de viaje', async () => {
    const wb = new Workbook();
    await (service as unknown as ConHojas).hojaManifest(wb, { fecha_tour_id: fechaId });

    const ws = wb.getWorksheet('Manifest');
    assert.ok(ws);
    assert.deepEqual(valoresFila(ws, 2), [
      'Orden',
      'Nombre',
      'Categoría',
      'Documento',
      'Fecha de nacimiento',
      'Titular',
      'Reserva',
      'Teléfono',
      'Punto de salida',
      'Día 1 · Desayuno',
      'Día 1 · Almuerzo',
      'Día 1 · Cena',
      'Día 2 · Desayuno',
      'Día 2 · Almuerzo',
    ]);

    assert.deepEqual(valoresFila(ws, 3).slice(9), [
      'Cazón',
      'Pescado frito',
      'Perros calientes',
      'Pollo',
      'Pollo frito',
    ]);
    assert.deepEqual(valoresFila(ws, 4).slice(9), [
      'Sin selección',
      'Sin selección',
      'Sin selección',
      'Sin selección',
      'Pescado frito',
    ]);
  });

  it('la cocina lista las mismas columnas y cuenta por día y momento', async () => {
    const wb = new Workbook();
    await (service as unknown as ConHojas).hojasCocina(wb, { fecha_tour_id: fechaId });

    const detalle = wb.getWorksheet('Detalle');
    assert.ok(detalle);
    assert.deepEqual(valoresFila(detalle, 1).slice(6), [
      'Día 1 · Desayuno',
      'Día 1 · Almuerzo',
      'Día 1 · Cena',
      'Día 2 · Desayuno',
      'Día 2 · Almuerzo',
      'Alergias',
    ]);
    assert.deepEqual(valoresFila(detalle, 2).slice(6, 11), [
      'Cazón',
      'Pescado frito',
      'Perros calientes',
      'Pollo',
      'Pollo frito',
    ]);
    assert.deepEqual(valoresFila(detalle, 3).slice(6, 11), [
      'Sin selección',
      'Sin selección',
      'Sin selección',
      'Sin selección',
      'Pescado frito',
    ]);

    const resumen = wb.getWorksheet('Resumen');
    assert.ok(resumen);
    assert.deepEqual(bloqueResumen(resumen, 'DÍA 1 · ALMUERZOS'), [
      { opcion: 'Pescado frito', cantidad: 1, pasajeros: 'Ana Ruiz (VJ-2026-00020)' },
    ]);
    assert.deepEqual(bloqueResumen(resumen, 'DÍA 1 · CENAS'), [
      { opcion: 'Perros calientes', cantidad: 1, pasajeros: 'Ana Ruiz (VJ-2026-00020)' },
    ]);
    assert.deepEqual(bloqueResumen(resumen, 'DÍA 2 · ALMUERZOS'), [
      { opcion: 'Pescado frito', cantidad: 1, pasajeros: 'Beto Díaz (VJ-2026-00020)' },
      { opcion: 'Pollo frito', cantidad: 1, pasajeros: 'Ana Ruiz (VJ-2026-00020)' },
    ]);
    assert.deepEqual(bloqueResumen(resumen, 'DÍA 2 · DESAYUNOS'), [
      { opcion: 'Pollo', cantidad: 1, pasajeros: 'Ana Ruiz (VJ-2026-00020)' },
    ]);
  });
});
