import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  AuditLog,
  FechaTour,
  PlantillaTerminosVersion,
  Tarifa,
  Tour,
  TourFormVersion,
} from '../../../database/entities';
import {
  aplicarOrdenYCursor,
  type ColumnaOrden,
  cortarPaginaKeyset,
  decodificarCursor,
  parsearPaginacion,
} from '../../../common/pagination';
import { patronBusqueda } from '../../../common/sql.util';
import type { CatalogoAdminOps, PrecargaTours, ResultadoFechasMasivo } from '../application/ports';
import { AdminFxService } from '../adminfx.service';
import { CatalogoService } from '../../catalogo/catalogo.service';
import { ToursService } from '../../tours/tours.service';
import { FechasService } from '../../fechas/fechas.service';
import type { OverridesClonarTour } from '../../catalogo/documento';

/**
 * Lecturas directas (repos) + helpers pesados delegados al service vía
 * ModuleRef (el service inyecta los UCs que consumen este puerto: el lazy
 * rompe el ciclo sin duplicar `tourFe`/`precargarTours`/etc).
 */
@Injectable()
export class LazyCatalogoAdminOps implements CatalogoAdminOps {
  constructor(
    private readonly ref: ModuleRef,
    @InjectRepository(Tour) private readonly tourRepo: Repository<Tour>,
    @InjectRepository(FechaTour) private readonly fechaRepo: Repository<FechaTour>,
    @InjectRepository(Tarifa) private readonly tarifas: Repository<Tarifa>,
    @InjectRepository(TourFormVersion) private readonly formVersions: Repository<TourFormVersion>,
    @InjectRepository(PlantillaTerminosVersion) private readonly terminosVersiones: Repository<PlantillaTerminosVersion>,
    @InjectRepository(AuditLog) private readonly auditoriaRepo: Repository<AuditLog>,
    private readonly catalogoService: CatalogoService,
    private readonly toursService: ToursService,
    private readonly fechasService: FechasService,
  ) {}

  private get svc() {
    return this.ref.get(AdminFxService, { strict: false });
  }

  async listarTours(f: Record<string, string | undefined>) {
    const orden: ColumnaOrden[] = [
      { campo: 'creado_en', dir: 'DESC' },
      { campo: 'id', dir: 'DESC' },
    ];
    const qb = this.tourRepo.createQueryBuilder('t');
    if (f.estado) qb.andWhere('t.estado = :estado', { estado: f.estado });
    if (f.tipo) qb.andWhere('t.tipo = :tipo', { tipo: f.tipo });
    if (f.busqueda || f.q) {
      const q = patronBusqueda(f.busqueda ?? f.q ?? '');
      qb.andWhere('(LOWER(t.nombre) LIKE :q OR LOWER(t.clave) LIKE :q)', { q });
    }
    const { limite, cursor } = parsearPaginacion({ limite: f.limite, cursor: f.cursor });
    const total = await qb.getCount();
    aplicarOrdenYCursor(qb, 't', orden, decodificarCursor(cursor));
    const filas = await qb.take(limite + 1).getMany();
    const { datos, siguiente_cursor } = cortarPaginaKeyset(filas, limite, orden);
    return { datos, total, siguiente_cursor };
  }

  buscarTour(id: string) {
    return this.tourRepo.findOne({ where: { id } });
  }

  buscarTourOrFail(id: string) {
    return this.tourRepo.findOneOrFail({ where: { id } });
  }

  guardarTourEntidad(tour: Tour) {
    return this.tourRepo.save(tour);
  }

  crearTourEntidad(datos: Partial<Tour>) {
    return this.tourRepo.save(this.tourRepo.create(datos));
  }

  buscarTerminosVersion(id: string) {
    return this.terminosVersiones.findOne({ where: { id } });
  }

  precargarTours(tours: Tour[]) {
    return this.svc.precargarTours(tours) as Promise<PrecargaTours>;
  }

  tourFe(t: Tour, pre?: PrecargaTours) {
    return this.svc.tourFe(t, pre as never);
  }

  statsSalidasPorTour(ids: string[]) {
    return this.svc.statsSalidasPorTour(ids);
  }

  duplicarCatalogo(id: string, overrides: unknown, usuarioId: string) {
    return this.catalogoService.duplicar(id, overrides as OverridesClonarTour, { usuarioId });
  }

  documentoCatalogo(id: string) {
    return this.catalogoService.documento(id);
  }

  guardarDocumentoCatalogo(id: string | null, body: unknown, usuarioId: string) {
    return this.catalogoService.guardarDocumento(id, body as never, { usuarioId });
  }

  async cambiarEstadoTourSvc(id: string, estado: 'activo' | 'archivado', usuarioId: string) {
    await this.toursService.cambiarEstado(id, estado, usuarioId);
  }

  formularioPlantillaCatalogo(tourId: string, usuarioId: string) {
    return this.catalogoService.formularioPlantilla(tourId, usuarioId);
  }

  publicarFormularioSvc(tourId: string, usuarioId: string) {
    return this.toursService.publicarFormulario(tourId, usuarioId);
  }

  requisitosSvc(id: string) {
    return this.toursService.requisitos(id);
  }

  async guardarPuntosCatalogo(
    tourId: string,
    puntos: { clave: string; hora: string; confirmar_hora?: boolean }[],
  ) {
    await this.catalogoService.guardarPuntos(tourId, puntos);
  }

  exportarCatalogoSvc() {
    return this.catalogoService.exportarCatalogo();
  }

  async auditar(datos: Partial<AuditLog>) {
    await this.auditoriaRepo.save(this.auditoriaRepo.create(datos));
  }

  limpiarCacheForm() {
    this.svc.limpiarCacheForm();
  }

  fechasDeTour(tourId: string) {
    return this.fechaRepo.find({ where: { tour_id: tourId }, order: { fecha_salida: 'ASC' } });
  }

  fechasTodas() {
    return this.fechaRepo.find({ order: { fecha_salida: 'ASC' } });
  }

  fechasConCupos(fechas: FechaTour[]) {
    return this.svc.fechasConCupos(fechas);
  }

  buscarFecha(id: string) {
    return this.fechaRepo.findOne({ where: { id } });
  }

  buscarFechaOrFail(id: string) {
    return this.fechaRepo.findOneOrFail({ where: { id } });
  }

  guardarFechaEntidad(fecha: FechaTour) {
    return this.fechaRepo.save(fecha);
  }

  crearFechaEntidad(datos: Partial<FechaTour>) {
    return this.fechaRepo.save(this.fechaRepo.create(datos));
  }

  fechaFe(f: FechaTour) {
    return this.svc.fechaFe(f);
  }

  contarTarifas(fechaId: string) {
    return this.tarifas.count({ where: { fecha_tour_id: fechaId } });
  }

  copiarMatrizTarifas(tourId: string, fechaId: string) {
    return this.svc.copiarMatrizTarifas(tourId, fechaId);
  }

  async cambiarEstadoFechaSvc(id: string, accion: string, usuarioId: string, motivo?: string) {
    await this.fechasService.cambiarEstado(id, accion as never, usuarioId, motivo);
  }

  async sobrecupoSvc(id: string, datos: { cantidad: number; motivo: string }, usuarioId: string) {
    await this.fechasService.sobrecupo(id, datos, usuarioId);
  }

  async fechasMasivoCatalogo(tourId: string, body: unknown) {
    return (await this.catalogoService.fechasMasivo(tourId, body as never)) as ResultadoFechasMasivo;
  }

  tarifasDeFechas(fechaIds: string[]) {
    return fechaIds.length ? this.tarifas.find({ where: { fecha_tour_id: In(fechaIds) } }) : Promise.resolve([]);
  }

  buscarTarifa(id: string) {
    return this.tarifas.findOne({ where: { id } });
  }

  guardarTarifaEntidad(t: Tarifa) {
    return this.tarifas.save(t);
  }

  crearTarifaEntidad(datos: Partial<Tarifa>) {
    return this.tarifas.save(this.tarifas.create(datos));
  }

  async eliminarTarifaEntidad(id: string) {
    await this.tarifas.delete({ id });
  }

  ultimasVersionesForm() {
    return this.svc.ultimasVersionesForm();
  }

  versionesFormDeTour(tourId: string) {
    return this.formVersions.find({ where: { tour_id: tourId }, order: { version: 'DESC' } });
  }

  buscarVersionBorrador(tourId: string) {
    return this.formVersions.findOne({
      where: { tour_id: tourId, estado: 'borrador' },
      order: { version: 'DESC' },
    });
  }

  async maxVersionForm(tourId: string) {
    const vs = await this.formVersions
      .createQueryBuilder('v')
      .where('v.tour_id = :t', { t: tourId })
      .getMany();
    return Math.max(0, ...vs.map((v) => v.version));
  }

  guardarVersionForm(v: TourFormVersion) {
    return this.formVersions.save(v);
  }

  crearVersionForm(datos: Partial<TourFormVersion>) {
    return this.formVersions.save(this.formVersions.create(datos));
  }
}
