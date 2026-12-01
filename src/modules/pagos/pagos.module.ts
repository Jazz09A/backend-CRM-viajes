import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  FechaTour,
  MetodoPago,
  Pago,
  Pasajero,
  Reembolso,
  Reserva,
  Tour,
} from '../../database/entities';
import { ArchivosModule } from '../archivos/archivos.module';
import { ConfiguracionModule } from '../configuracion/configuracion.module';
import { ReservasModule } from '../reservas/reservas.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { ComprobanteService } from './comprobante.service';
import { PagosController } from './pagos.controller';
import { PagosService } from './pagos.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Pago,
      Reembolso,
      Reserva,
      Pasajero,
      MetodoPago,
      FechaTour,
      Tour,
    ]),
    ConfiguracionModule,
    ReservasModule,
    ArchivosModule,
    VouchersModule,
  ],
  controllers: [PagosController],
  providers: [PagosService, ComprobanteService],
  exports: [PagosService, ComprobanteService],
})
export class PagosModule {}
