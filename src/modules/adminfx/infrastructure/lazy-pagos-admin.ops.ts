import { Inject, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MetodoPago, Pago, Reserva, Usuario } from '../../../database/entities';
import type { AppConfig } from '../../../config/configuration';
import type { DatosReembolso, PagosAdminOps, PrecargaReservas } from '../application/ports';
import { AdminFxService } from '../adminfx.service';
import { ConfiguracionService } from '../../configuracion/configuracion.service';
import { CONFIG_GW, type ConfiguracionGateway } from '../../reservas/application/ports';
import { PagosService } from '../../pagos/pagos.service';
import { ComprobanteService } from '../../pagos/comprobante.service';
import { ReservaStateMachine } from '../../reservas/reserva-state-machine';
import { VouchersService } from '../../vouchers/vouchers.service';

@Injectable()
export class LazyPagosAdminOps implements PagosAdminOps {
  constructor(
    private readonly ref: ModuleRef,
    @InjectRepository(Pago) private readonly pagos: Repository<Pago>,
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(MetodoPago) private readonly metodos: Repository<MetodoPago>,
    @InjectRepository(Usuario) private readonly usuarios: Repository<Usuario>,
    private readonly configService: ConfiguracionService,
    @Inject(CONFIG_GW) private readonly configGw: ConfiguracionGateway,
    private readonly appConfig: ConfigService<AppConfig, true>,
    private readonly pagosService: PagosService,
    private readonly comprobanteService: ComprobanteService,
    private readonly stateMachine: ReservaStateMachine,
    private readonly vouchersService: VouchersService,
  ) {}

  private get svc() {
    return this.ref.get(AdminFxService, { strict: false });
  }

  async listarPagos(f: Record<string, string | undefined>) {
    const qb = this.pagos.createQueryBuilder('p').orderBy('p.creado_en', 'ASC');
    if (f.estado) qb.andWhere('p.estado IN (:...est)', { est: f.estado.split(',') });
    if (f.reserva_id) qb.andWhere('p.reserva_id = :rid', { rid: f.reserva_id });
    if (f.busqueda) {
      qb.leftJoin(Reserva, 'r', 'r.id = p.reserva_id')
        .andWhere('(p.referencia LIKE :q OR r.codigo LIKE :q OR r.ref_corta LIKE :q)', { q: `%${f.busqueda}%` });
    }
    const limite = Math.min(Number(f.limite) || 20, 100);
    const cursor = f.cursor ? Number(f.cursor) : 0;
    const [rows, total] = await qb.skip(cursor).take(limite).getManyAndCount();
    return { rows, total, limite, cursor };
  }

  buscarPago(id: string) {
    return this.pagos.findOne({ where: { id } });
  }

  buscarReserva(id: string) {
    return this.reservas.findOne({ where: { id } });
  }

  reservasPorIds(ids: string[]) {
    return this.reservas.find({ where: { id: In(ids) } });
  }

  buscarMetodo(clave: string, soloActivos = false) {
    return this.metodos.findOne({ where: { clave, ...(soloActivos ? { activo: true } : {}) } });
  }

  buscarUsuario(id: string) {
    return this.usuarios.findOne({ where: { id } });
  }

  tasaVigente() {
    return this.appConfig.get('caFlags', { infer: true })?.CONFIG_GW
      ? this.configGw.tasaVigente()
      : this.configService.tasaVigente();
  }

  buscarPagoDuplicado(metodoClave: string, refNorm: string, excluirReservaId: string) {
    return this.pagos
      .createQueryBuilder('p')
      .innerJoin(MetodoPago, 'm', 'm.id = p.metodo_id')
      .where('m.clave = :clave', { clave: metodoClave })
      .andWhere('p.referencia_norm = :ref', { ref: refNorm })
      .andWhere('p.reserva_id != :rid', { rid: excluirReservaId })
      .andWhere('p.estado != :anulado', { anulado: 'anulado' })
      .getOne();
  }

  crearPago(datos: Partial<Pago>) {
    return this.pagos.save(this.pagos.create(datos));
  }

  clavesMetodo() {
    return this.svc.clavesMetodo();
  }

  pagoFe(p: Pago, claves?: Map<string, string>) {
    return this.svc.pagoFe(p, claves);
  }

  reservaFe(r: Reserva, opts?: { pre?: PrecargaReservas }) {
    return this.svc.reservaFe(r, opts as never);
  }

  precargarReservas(reservas: Reserva[]) {
    return this.svc.precargarReservas(reservas) as Promise<PrecargaReservas>;
  }

  generarRecibo(pagoId: string) {
    return this.svc.generarRecibo(pagoId);
  }

  urlRecibo(pagoId: string) {
    return this.comprobanteService.urlRecibo(pagoId);
  }

  async anularPago(id: string, motivo: string, usuarioId: string) {
    await this.pagosService.anular(id, motivo, usuarioId);
  }

  async recalcularEstadoPago(reservaId: string) {
    await this.pagosService.recalcularEstadoPago(reservaId);
  }

  registrarReembolso(id: string, datos: DatosReembolso, usuarioId: string) {
    return this.pagosService.registrarReembolso(id, datos, usuarioId);
  }

  async confirmarPagoTransicion(reservaId: string, usuarioId: string, motivo: string) {
    await this.stateMachine.transicionar(reservaId, 'confirmar_pago', { tipo: 'usuario', id: usuarioId }, { motivo });
  }

  async procesarVoucher(reservaId: string) {
    await this.vouchersService.procesarPendienteEnSegundoPlano(reservaId);
  }
}
