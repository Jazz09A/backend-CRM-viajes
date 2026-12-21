import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MetodoPago, Pago } from '../../../database/entities';
import { PagosService } from '../../pagos/pagos.service';
import { ComprobanteService } from '../../pagos/comprobante.service';
import type { PagoGateway } from '../application/ports';

@Injectable()
export class TypeOrmPagoGateway implements PagoGateway {
  constructor(
    @InjectRepository(Pago) private readonly pagos: Repository<Pago>,
    @InjectRepository(MetodoPago) private readonly metodos: Repository<MetodoPago>,
    private readonly pagosService: PagosService,
    private readonly comprobanteService: ComprobanteService,
  ) {}

  buscarMetodoActivo(clave: string) {
    return this.metodos.findOne({ where: { clave, activo: true } });
  }

  buscarPagoDuplicado(metodoClave: string, referenciaNorm: string, excluirReservaId: string) {
    return this.pagos
      .createQueryBuilder('p')
      .innerJoin(MetodoPago, 'm', 'm.id = p.metodo_id')
      .where('m.clave = :clave', { clave: metodoClave })
      .andWhere('p.referencia_norm = :ref', { ref: referenciaNorm })
      .andWhere('p.reserva_id != :rid', { rid: excluirReservaId })
      .andWhere('p.estado != :anulado', { anulado: 'anulado' })
      .getOne();
  }

  crearPago(datos: Partial<Pago>) {
    return this.pagos.save(this.pagos.create(datos));
  }

  async recalcularEstadoPago(reservaId: string) {
    await this.pagosService.recalcularEstadoPago(reservaId);
  }

  generarComprobanteEnSegundoPlano(pagoId: string) {
    return this.comprobanteService.generarEnSegundoPlano(pagoId);
  }
}
