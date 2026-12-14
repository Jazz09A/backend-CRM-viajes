import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { DataSource, EntityManager } from 'typeorm';

// El script corre fuera de Nest: cargar .env.local/.env para las claves y
// la conexión (las variables del entorno tienen prioridad sobre el archivo).
for (const nombre of ['.env.local', '.env']) {
  const ruta = resolve(nombre);
  if (!existsSync(ruta)) continue;
  for (const linea of readFileSync(ruta, 'utf8').split('\n')) {
    const m = linea.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !linea.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}

import { loadConfig } from '../config/configuration';
import { crearDataSource } from '../database/data-source';
import {
  FechaTour,
  PlantillaTerminos,
  PlantillaTerminosVersion,
  PoliticaCancelacion,
  PuntoSalida,
  Tarifa,
  Tour,
  TourFormVersion,
  TourPrecio,
  TourPuntoAbordaje,
  Usuario,
} from '../database/entities';
import { clonarDocumentoTour } from '../modules/catalogo/documento';
import type {
  ContextoAplicar,
  DocumentoTour,
  OverridesClonarTour,
} from '../modules/catalogo/documento';
import { ToursService } from '../modules/tours/tours.service';

/**
 * Clona un tour con su agregado completo (puntos, matriz de precios,
 * formulario, salidas, tarifas) a través del documento del catálogo: la
 * misma regla que el botón «Duplicar» del panel (`clonarDocumentoTour`).
 *
 * Caso de uso: variantes de un mismo producto — «mismo tour, otra fecha,
 * otro precio» (servicios privados, promos, temporada).
 *
 * Uso:
 *   pnpm duplicar:tour --origen=<clave|uuid> [--nombre="Nuevo tour"] \
 *     [--clave=slug] [--precio=120] [--precios='{"adulto":120,"nino":100}'] \
 *     [--fecha=YYYY-MM-DD]... [--hora=HH:MM] [--cupos=N] [--reserva=20] \
 *     [--politica=clave] [--terminos=clave] [--activar] [--dry-run]
 *
 * Producción (Postgres/Neon):
 *   DB_DRIVER=postgres pnpm duplicar:tour --origen=... ...
 *   (DATABASE_URL se lee de .env.local; con --dry-run no escribe nada).
 */

interface Opciones {
  origen: string;
  overrides: OverridesClonarTour;
  activar: boolean;
  dryRun: boolean;
}

const USO = `Uso:
  pnpm duplicar:tour --origen=<clave|uuid> [opciones]

Opciones:
  --nombre="..."     Nombre del clon (defecto: "<origen> (copia)")
  --clave=slug       Clave del catálogo (defecto: slug del nombre)
  --precio=N         Una sola cifra para adulto/niño/tercera edad (infante 0)
  --precios='{...}'  JSON por categoría: {"adulto":120,"nino":100,...}
  --fecha=YYYY-MM-DD Salida a crear publicada (repetible)
  --hora=HH:MM       Hora de salida (defecto: la del origen)
  --cupos=N          Cupos por salida (defecto: los del origen)
  --reserva=N        Abono por persona en USD (defecto: el del origen)
  --politica=clave   Política de cancelación (defecto: la del origen)
  --terminos=clave   Plantilla de términos (defecto: la del origen)
  --activar          Activa el clon si cumple los requisitos del servidor
  --dry-run          Simula sin escribir (toda la transacción se revierte)`;

function parseArgs(argv: string[]): Opciones {
  const opciones: Opciones = { origen: '', overrides: {}, activar: false, dryRun: false };
  const fechas: string[] = [];
  let precioUnico: number | null = null;
  let preciosJson: Record<string, number> | null = null;

  for (const arg of argv) {
    const [flag, ...resto] = arg.split('=');
    const valor = resto.join('=');
    if (flag === '--dry-run') opciones.dryRun = true;
    else if (flag === '--activar') opciones.activar = true;
    else if (flag === '--origen') opciones.origen = valor;
    else if (flag === '--nombre') opciones.overrides.nombre = valor;
    else if (flag === '--clave') opciones.overrides.clave = valor;
    else if (flag === '--precio') precioUnico = Number(valor);
    else if (flag === '--precios') preciosJson = JSON.parse(valor) as Record<string, number>;
    else if (flag === '--fecha') fechas.push(valor);
    else if (flag === '--hora') opciones.overrides.hora_salida = valor;
    else if (flag === '--cupos') opciones.overrides.cupos = Number(valor);
    else if (flag === '--reserva') opciones.overrides.reserva_usd = Number(valor);
    else if (flag === '--politica') opciones.overrides.politica = valor;
    else if (flag === '--terminos') opciones.overrides.terminos = valor;
    else if (flag === '--help' || flag === '-h') {
      console.log(USO);
      process.exit(0);
    } else {
      throw new Error(`Argumento desconocido: ${arg}\n\n${USO}`);
    }
  }

  if (!opciones.origen) throw new Error(`Falta --origen=<clave|uuid>\n\n${USO}`);

  if (precioUnico !== null) {
    if (!Number.isFinite(precioUnico) || precioUnico < 0) throw new Error('--precio debe ser >= 0');
    opciones.overrides.precios = { adulto: precioUnico, nino: precioUnico, tercera_edad: precioUnico };
  }
  if (preciosJson) opciones.overrides.precios = { ...opciones.overrides.precios, ...preciosJson } as DocumentoTour['precios'];
  if (fechas.length) {
    for (const f of fechas) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error(`Fecha inválida: ${f} (formato YYYY-MM-DD)`);
    }
    opciones.overrides.fechas = fechas;
  }
  return opciones;
}

/** Catálogos de referencia (misma forma que CatalogoService.contexto). */
async function construirContexto(em: EntityManager): Promise<ContextoAplicar> {
  const politicas = await em.getRepository(PoliticaCancelacion).find();
  const terminos = await em.getRepository(PlantillaTerminos).find();
  const puntos = await em.getRepository(PuntoSalida).find();
  const admin = (await em.getRepository(Usuario).find()).find((u) =>
    (u.roles ?? []).some((r) => r === 'superadmin' || r === 'administrador'),
  );
  return {
    autorId: admin?.id ?? null,
    politicas: new Map(politicas.filter((p) => p.clave).map((p) => [p.clave as string, p.id])),
    terminos: new Map(terminos.filter((t) => t.clave).map((t) => [t.clave as string, t.id])),
    puntos: new Map(puntos.map((p) => [p.clave, p])),
  };
}

async function procesar(ds: DataSource, opciones: Opciones) {
  const ejecutar = async <T>(fn: (em: EntityManager) => Promise<T>): Promise<T> => {
    if (!opciones.dryRun) return ds.transaction(async (em) => fn(em));
    // Simulación: la transacción siempre se revierte — el reporte refleja
    // lo que se escribiría sin tocar la base (patrón del importador).
    try {
      return await ds.transaction(async (em) => {
        const resultado = await fn(em);
        throw { __rollbackSimulacion: resultado };
      });
    } catch (error) {
      if (error && typeof error === 'object' && '__rollbackSimulacion' in error) {
        return (error as { __rollbackSimulacion: T }).__rollbackSimulacion;
      }
      throw error;
    }
  };

  return ejecutar(async (em) => {
    const repoTours = em.getRepository(Tour);
    const origen =
      (await repoTours.findOne({ where: { clave: opciones.origen } })) ??
      (await repoTours.findOne({ where: { id: opciones.origen } }));
    if (!origen) throw new Error(`No existe tour con clave/id «${opciones.origen}»`);

    const ctx = await construirContexto(em);
    const clon = await clonarDocumentoTour(em, origen.id, opciones.overrides, ctx);

    // ToursService sólo depende de repositorios: con los del EntityManager
    // la activación y los requisitos quedan dentro de la transacción.
    const toursService = new ToursService(
      em.getRepository(Tour),
      em.getRepository(TourPuntoAbordaje),
      em.getRepository(TourFormVersion),
      em.getRepository(FechaTour),
      em.getRepository(PlantillaTerminosVersion),
      em.getRepository(Tarifa),
    );

    let requisitos: { clave: string; ok: boolean; detalle: string }[] | null = null;
    if (opciones.activar) {
      await toursService.cambiarEstado(clon.tourId, 'activo', ctx.autorId ?? '');
    } else {
      requisitos = await toursService.requisitos(clon.tourId);
    }

    const clonFila = await repoTours.findOneOrFail({ where: { id: clon.tourId } });
    const fechas = await em.getRepository(FechaTour).find({
      where: { tour_id: clon.tourId },
      order: { fecha_salida: 'ASC' },
    });
    const tarifas = fechas.length
      ? await em.getRepository(Tarifa).find({ where: { fecha_tour_id: fechas[0].id } })
      : [];
    const puntos = await em.getRepository(TourPuntoAbordaje).find({ where: { tour_id: clon.tourId } });
    const precios = await em.getRepository(TourPrecio).find({ where: { tour_id: clon.tourId } });

    return { origen, clon, clonFila, requisitos, fechas, tarifas, puntos, precios };
  });
}

async function main() {
  const opciones = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const ds = crearDataSource(config);
  await ds.initialize();
  if (config.dbDriver === 'sqlite') await ds.synchronize();

  try {
    const r = await procesar(ds, opciones);
    const titulo = opciones.dryRun ? 'SIMULACIÓN (no se escribió nada)' : 'CLONACIÓN';
    console.log(`\n=== Duplicar tour · ${titulo} ===`);
    console.log(`Origen: ${r.origen.nombre} (${r.origen.clave ?? r.origen.id})`);
    console.log(`Clon:   ${r.clonFila.nombre}`);
    console.log(`        id=${r.clon.tourId} · clave=${r.clonFila.clave} · estado=${r.clonFila.estado}`);
    console.log(`\nPuntos de abordaje: ${r.puntos.length}`);
    for (const p of r.puntos) console.log(`  · ${p.clave} ${p.hora}${p.confirmar_hora ? ' (por confirmar)' : ''}`);
    console.log(`\nMatriz de precios:`);
    for (const p of r.precios) console.log(`  · ${p.categoria}: $${p.precio_usd}`);
    console.log(`\nSalidas: ${r.fechas.length}`);
    for (const f of r.fechas) {
      console.log(`  · ${f.fecha_salida} ${f.hora_salida} · ${f.estado} · ${f.cupos_total} cupos`);
    }
    if (r.fechas.length && r.tarifas.length) {
      console.log(`  tarifas de ${r.fechas[0].fecha_salida}: ` + r.tarifas.map((t) => `${t.categoria}=$${t.precio_usd}`).join(' '));
    }
    console.log(`\nPolítica: ${r.clonFila.politica_cancelacion_id ?? '—'} · Términos: ${r.clonFila.plantilla_terminos_id ?? '—'}`);
    console.log(`Abono por persona (reserva_usd): $${r.clonFila.reserva_usd ?? '—'}`);
    if (r.requisitos) {
      console.log(`\nRequisitos de activación:`);
      for (const req of r.requisitos) console.log(`  · ${req.ok ? 'OK ' : 'FALTA'} ${req.clave} — ${req.detalle}`);
      console.log(`\nEl tour quedó en borrador: actívalo desde el panel o repite con --activar.`);
    }
    console.log('');
  } finally {
    await ds.destroy();
  }
}

if (require.main === module) {
  void main().catch((e: Error) => {
    console.error(`\nError: ${e.message}\n`);
    process.exit(1);
  });
}
