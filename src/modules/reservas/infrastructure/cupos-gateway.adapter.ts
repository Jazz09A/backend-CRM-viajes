import { Injectable } from '@nestjs/common';
import { CuposService, type OpcionCupo } from '../../cupos/cupos.service';
import type { CupoGateway, DisponibilidadCupo } from '../application/ports';

@Injectable()
export class CuposGatewayAdapter implements CupoGateway {
  constructor(private readonly cupos: CuposService) {}

  disponibilidad(fechaId: string): Promise<DisponibilidadCupo> {
    return this.cupos.disponibilidad(fechaId);
  }

  retener(
    fechaId: string,
    reservaId: string,
    n: number,
    opciones: OpcionCupo[] = [],
    tipo: 'hold' | 'ajuste_hold' | 'venta' = 'hold',
    requestId?: string,
  ): Promise<boolean> {
    return this.cupos.retener(fechaId, reservaId, n, opciones, tipo, requestId);
  }

  liberar(
    fechaId: string,
    reservaId: string,
    n: number,
    opciones: OpcionCupo[] = [],
    tipo: 'liberacion' | 'venta_liberada' = 'liberacion',
    requestId?: string,
    deVendidos = false,
  ): Promise<void> {
    return this.cupos.liberar(fechaId, reservaId, n, opciones, tipo, requestId, deVendidos);
  }

  vender(fechaId: string, n: number): Promise<void> {
    return this.cupos.vender(fechaId, n);
  }
}
