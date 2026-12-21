import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  EnlaceReserva,
  FechaTour,
  Firma,
  Pasajero,
  PlantillaTerminosVersion,
  Reserva,
  ReservaEstadoHistorial,
  Tarifa,
  Tour,
  TourFormVersion,
  Voucher,
} from '../../database/entities';
import { CuposModule } from '../cupos/cupos.module';
import { ConfiguracionModule } from '../configuracion/configuracion.module';
import { ReservasController } from './reservas.controller';
import { ReservasService } from './reservas.service';
import { ReservaStateMachine } from './reserva-state-machine';
import { ReservaStateMachineLegacy } from './infrastructure/reserva-state-machine.legacy';
import { MotorTransiciones } from './application/motor-transiciones';
import { TypeOrmUnidadTrabajo } from './infrastructure/typeorm-unidad-trabajo';
import { RELOJ, type Reloj } from '../../common/reloj';
import { CrearReservaUC } from './application/crear-reserva';
import { CancelarReservaUC } from './application/cancelar-reserva';
import { RegenerarEnlaceUC } from './application/regenerar-enlace';
import { ExtenderHoldUC } from './application/extender-hold';
import { CONFIG_GW, CUPO_GW, OUTBOX_PORT, RESERVA_REPO, UNIDAD_TRABAJO } from './application/ports';
import type {
  ConfiguracionGateway,
  CupoGateway,
  OutboxPort,
  ReservaRepository,
  UnidadTrabajo,
} from './application/ports';
import { TypeOrmReservaRepository } from './infrastructure/typeorm-reserva.repository';
import { TypeOrmOutboxPublisher } from './infrastructure/typeorm-outbox.publisher';
import { CuposGatewayAdapter } from './infrastructure/cupos-gateway.adapter';
import { ConfiguracionGatewayAdapter } from './infrastructure/configuracion-gateway.adapter';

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
      Tarifa,
      Firma,
      PlantillaTerminosVersion,
    ]),
    CuposModule,
    ConfiguracionModule,
  ],
  controllers: [ReservasController],
  providers: [
    ReservasService,
    ReservaStateMachine,
    ReservaStateMachineLegacy,
    { provide: RESERVA_REPO, useClass: TypeOrmReservaRepository },
    { provide: CUPO_GW, useClass: CuposGatewayAdapter },
    { provide: CONFIG_GW, useClass: ConfiguracionGatewayAdapter },
    { provide: OUTBOX_PORT, useClass: TypeOrmOutboxPublisher },
    { provide: UNIDAD_TRABAJO, useClass: TypeOrmUnidadTrabajo },
    {
      provide: MotorTransiciones,
      useFactory: (
        unidad: UnidadTrabajo,
        repo: ReservaRepository,
        cupos: CupoGateway,
        config: ConfiguracionGateway,
        outbox: OutboxPort,
        reloj: Reloj,
      ) => new MotorTransiciones(unidad, repo, cupos, config, outbox, reloj),
      inject: [UNIDAD_TRABAJO, RESERVA_REPO, CUPO_GW, CONFIG_GW, OUTBOX_PORT, RELOJ],
    },
    {
      provide: CrearReservaUC,
      useFactory: (repo: ReservaRepository, cupos: CupoGateway, sm: ReservaStateMachine, reloj: Reloj) =>
        new CrearReservaUC(repo, cupos, sm, reloj),
      inject: [RESERVA_REPO, CUPO_GW, ReservaStateMachine, RELOJ],
    },
    {
      provide: CancelarReservaUC,
      useFactory: (sm: ReservaStateMachine) => new CancelarReservaUC(sm),
      inject: [ReservaStateMachine],
    },
    {
      provide: RegenerarEnlaceUC,
      useFactory: (repo: ReservaRepository, sm: ReservaStateMachine, reloj: Reloj) =>
        new RegenerarEnlaceUC(repo, sm, reloj),
      inject: [RESERVA_REPO, ReservaStateMachine, RELOJ],
    },
    {
      provide: ExtenderHoldUC,
      useFactory: (repo: ReservaRepository, reloj: Reloj) => new ExtenderHoldUC(repo, reloj),
      inject: [RESERVA_REPO, RELOJ],
    },
  ],
  exports: [ReservasService, ReservaStateMachine, RESERVA_REPO, CONFIG_GW],
})
export class ReservasModule {}
