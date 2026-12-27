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
  TODAS_ENTIDADES,
} from '../../database/entities';
import { cifrarTexto } from '../../common/datos-sensibles';
import { ExportacionesService } from './exportaciones.service';
import { OutboxLegacy } from '../../common/infrastructure/outbox.legacy';

/**
 * Exportación `manifest` por salida: una fila por pasajero de reservas no
 * canceladas con la **cédula completa y la fecha de nacimiento en claro**
 * (documento interno de la agencia), encabezado con título de la salida,
 * cebra y fila de total.
 */
describe('ExportacionesService · manifest', () => {
  let ds: DataSource;
  let service: ExportacionesService;
  let fechaId = '';

  type ConHojaManifest = {
    hojaManifest(wb: Workbook, filtros: Record<string, unknown>): Promise<void>;
  };

  const valoresFila = (ws: Worksheet, n: number) =>
    (ws.getRow(n).values as unknown[]).slice(1);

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

    const reserva = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000010',
        codigo: 'VJ-2026-00010',
        fecha_tour_id: fecha.id,
        estado: 'confirmada',
        cupo_estado: 'vendido',
        cupo_pasajeros: 2,
        respuestas_globales: { punto_abordaje: 'guatire_centro' },
        creada_por: uuidv7(),
        ultima_actividad_en: new Date(),
      }),
    );

    const pasajero = (
      orden: number,
      nombre: string,
      categoria: 'adulto' | 'nino',
      tipoDoc: 'V' | 'E' | 'P' | 'otro',
      documento: string,
      nacimiento: string,
      respuestas: Record<string, unknown> = {},
    ) =>
      ds.getRepository(Pasajero).save(
        ds.getRepository(Pasajero).create({
          reserva_id: reserva.id,
          orden,
          nombre,
          es_titular: orden === 1,
          categoria,
          tipo_doc: tipoDoc,
          documento_enc: cifrarTexto(documento),
          fecha_nacimiento_enc: cifrarTexto(nacimiento),
          telefono: '+58 412 5551234',
          respuestas,
        }),
      );

    await pasajero(1, 'María Pérez', 'adulto', 'V', '12345678', '1988-04-12');
    await pasajero(2, 'Luis Pérez', 'nino', 'P', 'AB123456', '2016-09-03', {
      punto_abordaje: 'caracas',
    });

    // Reserva cancelada: no debe aparecer en el manifiesto.
    const cancelada = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000011',
        codigo: 'VJ-2026-00011',
        fecha_tour_id: fecha.id,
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
        categoria: 'adulto',
        tipo_doc: 'V',
        documento_enc: cifrarTexto('99999999'),
        fecha_nacimiento_enc: cifrarTexto('1990-01-01'),
      }),
    );
  });

  after(async () => {
    await ds.destroy();
  });

  it('lista una fila por pasajero con cédula completa y fecha de nacimiento', async () => {
    const wb = new Workbook();
    await (service as unknown as ConHojaManifest).hojaManifest(wb, { fecha_tour_id: fechaId });

    const ws = wb.getWorksheet('Manifest');
    assert.ok(ws);

    // Título de la salida en la primera fila.
    assert.match(String(ws.getCell('A1').value), /Manifiesto · Morrocoy · 20\/12\/2026 · 6:30 a\. m\./);

    // Encabezados en la segunda fila.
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
    ]);

    // Documento completo (con tipo) y fecha de nacimiento legible.
    assert.deepEqual(valoresFila(ws, 3), [
      1,
      'María Pérez',
      'Adulto',
      'V-12345678',
      '12/04/1988',
      'Sí',
      'VJ-2026-00010',
      '+58 412 5551234',
      'Guatire Centro (06:30)',
    ]);
    assert.deepEqual(valoresFila(ws, 4), [
      2,
      'Luis Pérez',
      'Niño',
      'P-AB123456',
      '03/09/2016',
      'No',
      'VJ-2026-00010',
      '+58 412 5551234',
      'Caracas — punto por confirmar',
    ]);

    // Fila de total y la reserva cancelada no genera fila.
    assert.equal(String(ws.getCell(`A${ws.rowCount}`).value), 'Total de pasajeros: 2');
    for (let n = 1; n <= ws.rowCount; n++) {
      assert.notEqual(String(ws.getRow(n).getCell(2).value ?? ''), 'Cancelada');
    }
  });

  it('en salidas por_pareja agrega la columna Pareja y agrupa por orden', async () => {
    const tour = await ds.getRepository(Tour).save(
      ds.getRepository(Tour).create({
        nombre: 'Villa Paraíso',
        tipo: 'full_day',
        estado: 'activo',
        unidad_precio: 'por_pareja',
      }),
    );
    const fecha = await ds.getRepository(FechaTour).save(
      ds.getRepository(FechaTour).create({
        tour_id: tour.id,
        fecha_salida: '2026-12-18',
        hora_salida: '06:00',
        cupos_total: 24,
        estado: 'publicada',
        unidad_precio: 'por_pareja',
      }),
    );
    const reserva = await ds.getRepository(Reserva).save(
      ds.getRepository(Reserva).create({
        ref_corta: 'R-00000020',
        codigo: 'VJ-2026-00020',
        fecha_tour_id: fecha.id,
        estado: 'confirmada',
        cupo_estado: 'vendido',
        cupo_pasajeros: 3,
        creada_por: uuidv7(),
        ultima_actividad_en: new Date(),
      }),
    );
    const px = (orden: number, nombre: string) =>
      ds.getRepository(Pasajero).save(
        ds.getRepository(Pasajero).create({
          reserva_id: reserva.id,
          orden,
          nombre,
          es_titular: orden === 1,
          categoria: 'adulto',
          tipo_doc: 'V',
          documento_enc: cifrarTexto(`1234567${orden}`),
          fecha_nacimiento_enc: cifrarTexto('1988-04-12'),
        }),
      );
    await px(1, 'María');
    await px(2, 'José');
    await px(3, 'Luis');

    const wb = new Workbook();
    await (service as unknown as ConHojaManifest).hojaManifest(wb, { fecha_tour_id: fecha.id });
    const ws = wb.getWorksheet('Manifest');
    assert.ok(ws);

    const encabezados = valoresFila(ws, 2);
    assert.equal(encabezados[3], 'Pareja');
    assert.equal(valoresFila(ws, 3)[3], 'Pareja 1');
    assert.equal(valoresFila(ws, 4)[3], 'Pareja 1');
    assert.equal(valoresFila(ws, 5)[3], 'Individual');
  });
});
