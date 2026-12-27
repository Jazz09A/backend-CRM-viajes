import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MetodoPago, Reserva } from '../../../database/entities';
import type { ReservaAdminOps } from '../application/ports';
import { AdminFxService } from '../adminfx.service';
import { ReservasService } from '../../reservas/reservas.service';

/**
 * Resolución perezosa del service: AdminFxService inyecta el UC que consume
 * este puerto — ModuleRef.get rompe el ciclo sin duplicar los métodos grandes.
 */
@Injectable()
export class LazyReservaAdminOps implements ReservaAdminOps {
  constructor(
    private readonly ref: ModuleRef,
    @InjectRepository(Reserva) private readonly reservas: Repository<Reserva>,
    @InjectRepository(MetodoPago) private readonly metodos: Repository<MetodoPago>,
    private readonly reservasService: ReservasService,
  ) {}

  private get svc() {
    return this.ref.get(AdminFxService, { strict: false });
  }

  crearReservaBase(datos: { fecha_tour_id: string; referencia_interna?: string }, usuarioId: string) {
    return this.reservasService.crear(datos, usuarioId) as Promise<never>;
  }

  guardarPrecio(id: string, body: never, usuarioId: string) {
    return this.svc.guardarPrecio(id, body, usuarioId) as Promise<Record<string, unknown>>;
  }

  registrarPagoReserva(id: string, pago: never, usuarioId: string) {
    return this.svc.registrarPagoReserva(id, pago, usuarioId);
  }

  reservaFe(r: Reserva) {
    return this.svc.reservaFe(r);
  }

  buscarReserva(id: string) {
    return this.reservas.findOne({ where: { id } });
  }

  buscarMetodoActivo(clave: string) {
    return this.metodos.findOne({ where: { clave, activo: true } });
  }
}
