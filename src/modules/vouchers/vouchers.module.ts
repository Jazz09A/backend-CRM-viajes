import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Archivo,
  Configuracion,
  FechaTour,
  Firma,
  OutboxEvento,
  Pasajero,
  Reserva,
  Tour,
  TourPuntoAbordaje,
  Voucher,
} from '../../database/entities';
import { ArchivosModule } from '../archivos/archivos.module';
import { ReservasModule } from '../reservas/reservas.module';
import { CorreoModule } from '../correo/correo.module';
import { VouchersController } from './vouchers.controller';
import { VouchersService } from './vouchers.service';
import { VoucherPdfService } from './voucher-pdf.service';
import { VouchersGateway } from './vouchers.gateway';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Voucher,
      Archivo,
      Reserva,
      Pasajero,
      FechaTour,
      Tour,
      TourPuntoAbordaje,
      Firma,
      Configuracion,
      OutboxEvento,
    ]),
    ConfigModule,
    ArchivosModule,
    ReservasModule,
    CorreoModule,
  ],
  controllers: [VouchersController],
  providers: [VouchersService, VoucherPdfService, VouchersGateway],
  exports: [VouchersService, VoucherPdfService],
})
export class VouchersModule {}
