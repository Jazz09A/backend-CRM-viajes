import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  EnlaceReserva,
  FechaTour,
  Pasajero,
  Reserva,
  ReservaEstadoHistorial,
  Tour,
  TourFormVersion,
  Voucher,
} from '../../database/entities';
import { CuposModule } from '../cupos/cupos.module';
import { ConfiguracionModule } from '../configuracion/configuracion.module';
import { ReservasController } from './reservas.controller';
import { ReservasService } from './reservas.service';
import { ReservaStateMachine } from './reserva-state-machine';
import { RESERVA_REPO } from './application/ports';
import { TypeOrmReservaRepository } from './infrastructure/typeorm-reserva.repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Reserva,
      EnlaceReserva,
      Pasajero,
      FechaTour,
      Tour,
      TourFormVersion,
      ReservaEstadoHistorial,
      Voucher,
    ]),
    CuposModule,
    ConfiguracionModule,
  ],
  controllers: [ReservasController],
  providers: [
    ReservasService,
    ReservaStateMachine,
    { provide: RESERVA_REPO, useClass: TypeOrmReservaRepository },
  ],
  exports: [ReservasService, ReservaStateMachine],
})
export class ReservasModule {}
