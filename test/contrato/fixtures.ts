import { createHash } from 'crypto';
import { DataSource } from 'typeorm';
import {
  Configuracion,
  FechaTour,
  MetodoPago,
  PlantillaTerminos,
  PlantillaTerminosVersion,
  Tarifa,
  Tour,
} from '../../src/database/entities';

// Semilla mínima para el flujo público completo: tour publicado con tarifa,
// términos vigentes, método de pago activo y reporte de pago habilitado.

export interface Fixtures {
  tourId: string;
  fechaId: string;
  terminosVersionId: string;
  metodoClave: string;
}

export async function sembrarBase(ds: DataSource, reportePagoCliente = true): Promise<Fixtures> {
  const repo = <T extends object>(e: new () => T) => ds.getRepository(e);

  const tour = await repo(Tour).save(
    repo(Tour).create({
      clave: 'full-day-contrato',
      nombre: 'Full Day Contrato',
      tipo: 'full_day',
      estado: 'activo',
      incluye: [],
      notas: [],
      itinerario: [],
      cupos: 10,
    }),
  );

  const fecha = await repo(FechaTour).save(
    repo(FechaTour).create({
      tour_id: tour.id,
      fecha_salida: '2027-03-20',
      hora_salida: '06:00',
      cupos_total: 10,
      sobrecupo_autorizado: 0,
      cupos_retenidos: 0,
      cupos_vendidos: 0,
      estado: 'publicada',
      corte_venta_horas: 12,
      unidad_precio: 'por_persona',
      version: 1,
    }),
  );

  await repo(Tarifa).save(
    repo(Tarifa).create({
      fecha_tour_id: fecha.id,
      categoria: 'adulto',
      edad_min: 18,
      edad_max: 120,
      precio_usd: '48.00',
    }),
  );

  const plantilla = await repo(PlantillaTerminos).save(
    repo(PlantillaTerminos).create({ nombre: 'Términos Escapate', clave: 'escapate-v1' }),
  );
  const contenido = 'Términos y condiciones de prueba para contrato.';
  const version = await repo(PlantillaTerminosVersion).save(
    repo(PlantillaTerminosVersion).create({
      plantilla_id: plantilla.id,
      version: 1,
      contenido,
      hash_sha256: createHash('sha256').update(contenido).digest('hex'),
      estado: 'publicada',
      publicada_en: new Date(),
    }),
  );

  const metodo = await repo(MetodoPago).save(
    repo(MetodoPago).create({
      clave: 'pago_movil',
      nombre: 'Pago Móvil',
      moneda: 'USD',
      datos_cuenta: {},
      campos_requeridos: [],
      requiere_comprobante: false,
      solo_operador: false,
      activo: true,
      orden: 1,
    }),
  );

  // El reporte de pago por el formulario público viene desactivado por defecto.
  await repo(Configuracion).save(
    repo(Configuracion).create({
      clave: 'reporte_pago_cliente',
      valor: reportePagoCliente,
      actualizado_en: new Date(),
    }),
  );

  return { tourId: tour.id, fechaId: fecha.id, terminosVersionId: version.id, metodoClave: metodo.clave };
}
