import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { DataSource } from 'typeorm';
import { Workbook, Worksheet } from 'exceljs';
import { v7 as uuidv7 } from 'uuid';
import {
  Exportacion,
  FechaTour,
  Pasajero,
  PuntoSalida,
  Reserva,
  Tour,
  TourFormVersion,
  TODAS_ENTIDADES,
} from '../../database/entities';
import { ExportacionesService } from './exportaciones.service';
import { OutboxLegacy } from '../../common/infrastructure/outbox.legacy';

/**
 * Exportación `cocina` por salida: hoja **Resumen** con el conteo por
 * opción (etiquetas del formulario, no valores internos) y hoja **Detalle**
 * con una fila por pasajero de reservas no canceladas —comidas, punto de
 * salida, teléfono y alergias—. Quien no eligió una comida queda como
 * «Sin selección».
 */
describe('ExportacionesService · cocina', () => {
  let ds: DataSource;
  let service: ExportacionesService;
  let fechaId = '';

  type ConHojasCocina = {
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

  /** Filas {opcion, cantidad, pasajeros} de un bloque del Resumen. */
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
      ds.getRepository(Tour).create({ nombre: 'Morrocoy', tipo: 'full_day', estado: 'activo' }),
    );
    const fecha = await ds.getRepository(FechaTour).save(
      ds.getRepository(FechaTour).create({
        tour_id: tour.id,
        fecha_salida: '2026-12-20',
        hora_salida: '06:30',
        cupos_total: 20,
        estado: 'publicada',
      }),
    );
    fechaId = fecha.id;

    await ds.getRepository(PuntoSalida).save(
      ds.getRepository(PuntoSalida).create({
        clave: 'guatire_centro',
        nombre: 'Guatire Centro',
        hora: '06:30',
        ciudad: 'Guatire',
      }),
    );
    await ds.getRepository(PuntoSalida).save(
      ds.getRepository(PuntoSalida).create({
        clave: 'los_teques',
        nombre: 'Los Teques',
        hora: '07:00',
        ciudad: 'Los Teques',
      }),
    );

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
            {
              id: 'almuerzo',
              label: 'Almuerzo',
              tipo: 'select',
              opciones: [
                { valor: 'casero', label: 'Casero criollo' },
                { valor: 'internacional', label: 'Internacional' },
              ],
            },
            {
              id: 'menu_infantil',
              label: 'Menú infantil',
              tipo: 'select',
              opciones: [{ valor: 'nino', label: 'Menú niño' }],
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
        cupo_pasajeros: 3,
        respuestas_globales: { punto_abordaje: 'guatire_centro' },
        creada_por: uuidv7(),
        ultima_actividad_en: new Date(),
      }),
    );

    const pasajero = (
      orden: number,
      nombre: string,
      categoria: 'adulto' | 'nino',
      telefono: string | null,
      respuestas: Record<string, unknown>,
    ) =>
      ds.getRepository(Pasajero).save(
        ds.getRepository(Pasajero).create({
          reserva_id: reserva.id,
          orden,
          nombre,
          es_titular: orden === 1,
          categoria,
          telefono,
          respuestas,
        }),
      );

    await pasajero(1, 'María Pérez', 'adulto', '+58 412 5551234', {
      sabor_desayuno: 'cazon',
      almuerzo: 'casero',
      detalle_alergias: 'Mariscos, lactosa',
    });
    // Desayuno heredado del multiselect (array) y punto de salida propio.
    await pasajero(2, 'Luis Pérez', 'nino', '+58 412 5559876', {
      sabor_desayuno: ['pollo', 'queso'],
      almuerzo: 'internacional',
      menu_infantil: 'nino',
      punto_abordaje: 'los_teques',
    });
    // Sin comidas ni alergias: debe aparecer con «Sin selección».
    await pasajero(3, 'Sin Comidas', 'nino', null, {});

    // Reserva cancelada: no debe aparecer en ninguna hoja.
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
        respuestas: { sabor_desayuno: 'cazon', almuerzo: 'casero' },
      }),
    );
  });

  after(async () => {
    await ds.destroy();
  });

  it('Resume cuenta las mismas opciones que el detalle, con etiquetas del formulario', async () => {
    const wb = new Workbook();
    await (service as unknown as ConHojasCocina).hojasCocina(wb, { fecha_tour_id: fechaId });

    const ws = wb.getWorksheet('Resumen');
    assert.ok(ws);
    assert.match(String(ws.getCell('A1').value), /Cocina · Morrocoy · 20\/12\/2026 · 6:30 a\. m\./);

    assert.deepEqual(bloqueResumen(ws, 'ALMUERZOS'), [
      { opcion: 'Casero criollo', cantidad: 1, pasajeros: 'María Pérez (VJ-2026-00003)' },
      { opcion: 'Internacional', cantidad: 1, pasajeros: 'Luis Pérez (VJ-2026-00003)' },
    ]);
    assert.deepEqual(bloqueResumen(ws, 'DESAYUNOS'), [
      { opcion: 'Cazón', cantidad: 1, pasajeros: 'María Pérez (VJ-2026-00003)' },
      { opcion: 'Pollo', cantidad: 1, pasajeros: 'Luis Pérez (VJ-2026-00003)' },
      { opcion: 'Queso', cantidad: 1, pasajeros: 'Luis Pérez (VJ-2026-00003)' },
    ]);
    assert.deepEqual(bloqueResumen(ws, 'MENÚ INFANTIL'), [
      { opcion: 'Menú niño', cantidad: 1, pasajeros: 'Luis Pérez (VJ-2026-00003)' },
    ]);
  });

  it('Detalle lista una fila por pasajero con comidas, punto, teléfono y alergias', async () => {
    const wb = new Workbook();
    await (service as unknown as ConHojasCocina).hojasCocina(wb, { fecha_tour_id: fechaId });

    const ws = wb.getWorksheet('Detalle');
    assert.ok(ws);
    assert.deepEqual(valoresFila(ws, 1), [
      'Reserva',
      'Titular',
      'Pasajero',
      'Categoría',
      'Teléfono',
      'Punto de salida',
      'Desayuno',
      'Almuerzo',
      'Menú infantil',
      'Alergias',
    ]);

    assert.deepEqual(valoresFila(ws, 2), [
      'VJ-2026-00003',
      'María Pérez',
      'María Pérez',
      'Adulto',
      '+58 412 5551234',
      'Guatire Centro (06:30)',
      'Cazón',
      'Casero criollo',
      'Sin selección',
      'Mariscos, lactosa',
    ]);
    // Desayuno legado en array se une con ", "; el punto propio gana al global.
    assert.deepEqual(valoresFila(ws, 3), [
      'VJ-2026-00003',
      'María Pérez',
      'Luis Pérez',
      'Niño',
      '+58 412 5559876',
      'Los Teques (07:00)',
      'Pollo, Queso',
      'Internacional',
      'Menú niño',
      '',
    ]);
    // Quien no eligió comida queda como «Sin selección» y usa el punto global.
    assert.deepEqual(valoresFila(ws, 4), [
      'VJ-2026-00003',
      'María Pérez',
      'Sin Comidas',
      'Niño',
      '',
      'Guatire Centro (06:30)',
      'Sin selección',
      'Sin selección',
      'Sin selección',
      '',
    ]);

    // La reserva cancelada no genera fila.
    assert.deepEqual(valoresFila(ws, 5), []);
    assert.equal(buscarFila(ws, 'Cancelada'), -1);
  });
});
