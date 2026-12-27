import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Archivo,
  CodigoPromocional,
  CupoOpcion,
  EnlaceReserva,
  FechaTour,
  Firma,
  Idempotencia,
  MetodoPago,
  Pasajero,
  Pago,
  PlantillaTerminos,
  PlantillaTerminosVersion,
  PoliticaCancelacion,
  Reserva,
  ReservaAjuste,
  TasaCambio,
  Tarifa,
  Tour,
  TourFormVersion,
  TourPuntoAbordaje,
  Voucher,
} from '../../database/entities';
import { ConfiguracionModule } from '../configuracion/configuracion.module';
import { CuposModule } from '../cupos/cupos.module';
import { PagosModule } from '../pagos/pagos.module';
import { ReservasModule } from '../reservas/reservas.module';
import { ArchivosModule } from '../archivos/archivos.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { CorreoModule } from '../correo/correo.module';
import { PublicoController } from './publico.controller';
import { PublicoService } from './publico.service';
import { EnlaceAuthGuard } from './enlace-auth.guard';
import { OtpLimiteGuard } from './otp-limite.guard';
import { IniciarRegistroUC } from './application/iniciar-registro';
import { GuardarTitularUC } from './application/guardar-titular';
import { ConfirmarResumenUC } from './application/confirmar-resumen';
import { FirmarUC } from './application/firmar';
import { ReportarPagoUC } from './application/reportar-pago';
import { TypeOrmPagoGateway } from './infrastructure/typeorm-pago.gateway';
import { CONTEXTO_GW, IDEMPOTENCIA_GW, type ContextoGateway, type IdempotenciaGateway } from './application/contexto';
import { TypeOrmContextoGateway, TypeOrmIdempotenciaGateway } from './infrastructure/typeorm-contexto.gateway';
import { VouchersService } from '../vouchers/vouchers.service';
import { ReservaStateMachine } from '../reservas/reserva-state-machine';
import { EmailOtpService } from '../correo/otp.service';
import {
  CONFIG_GW,
  RESERVA_REPO,
  type ConfiguracionGateway,
  type ReservaRepository,
} from '../reservas/application/ports';
import {
  CLIENTE_GW,
  CORREO_ESTADO,
  PUBLICO_ARCHIVO_GW,
  VOUCHER_GW,
  PAGO_GW,
  type ArchivoGateway,
  type ClienteGateway,
  type CorreoEstado,
  type PagoGateway,
  type VoucherGateway,
} from './application/ports';
import { PublicoArchivoGateway, TypeOrmClienteGateway } from './infrastructure/publico.gateways';
import { RELOJ, type Reloj } from '../../common/reloj';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Reserva,
      EnlaceReserva,
      Pasajero,
      FechaTour,
      Tarifa,
      CupoOpcion,
      Tour,
      TourFormVersion,
      TourPuntoAbordaje,
      MetodoPago,
      Pago,
      ReservaAjuste,
      Firma,
      Voucher,
      PlantillaTerminosVersion,
      PlantillaTerminos,
      PoliticaCancelacion,
      TasaCambio,
      CodigoPromocional,
      Archivo,
      Idempotencia,
    ]),
    ConfiguracionModule,
    CuposModule,
    ReservasModule,
    PagosModule,
    ArchivosModule,
    VouchersModule,
    CorreoModule,
  ],
  controllers: [PublicoController],
  providers: [
    PublicoService,
    EnlaceAuthGuard,
    OtpLimiteGuard,

    // Enlace puerto → adaptador (composition root)
    { provide: CLIENTE_GW, useClass: TypeOrmClienteGateway },
    { provide: PUBLICO_ARCHIVO_GW, useClass: PublicoArchivoGateway },
    { provide: CORREO_ESTADO, useExisting: EmailOtpService },
    { provide: CONTEXTO_GW, useClass: TypeOrmContextoGateway },
    { provide: IDEMPOTENCIA_GW, useClass: TypeOrmIdempotenciaGateway },
    { provide: VOUCHER_GW, useExisting: VouchersService },
    { provide: PAGO_GW, useClass: TypeOrmPagoGateway },

    // Casos de uso
    {
      provide: IniciarRegistroUC,
      useFactory: (repo: ReservaRepository, sm: ReservaStateMachine, reloj: Reloj) =>
        new IniciarRegistroUC(repo, sm, reloj),
      inject: [RESERVA_REPO, ReservaStateMachine, RELOJ],
    },
    {
      provide: GuardarTitularUC,
      useFactory: (
        repo: ReservaRepository,
        sm: ReservaStateMachine,
        clientes: ClienteGateway,
        archivos: ArchivoGateway,
        config: ConfiguracionGateway,
        correo: CorreoEstado,
        reloj: Reloj,
      ) => new GuardarTitularUC(repo, sm, clientes, archivos, config, correo, reloj),
      inject: [RESERVA_REPO, ReservaStateMachine, CLIENTE_GW, PUBLICO_ARCHIVO_GW, CONFIG_GW, CORREO_ESTADO, RELOJ],
    },
    {
      provide: ConfirmarResumenUC,
      useFactory: (
        ctxGw: ContextoGateway,
        repo: ReservaRepository,
        idem: IdempotenciaGateway,
        sm: ReservaStateMachine,
        config: ConfiguracionGateway,
        reloj: Reloj,
      ) => new ConfirmarResumenUC(ctxGw, repo, idem, sm, config, reloj),
      inject: [CONTEXTO_GW, RESERVA_REPO, IDEMPOTENCIA_GW, ReservaStateMachine, CONFIG_GW, RELOJ],
    },
    {
      provide: FirmarUC,
      useFactory: (
        ctxGw: ContextoGateway,
        repo: ReservaRepository,
        idem: IdempotenciaGateway,
        sm: ReservaStateMachine,
        config: ConfiguracionGateway,
        archivos: ArchivoGateway,
        vouchers: VoucherGateway,
        reloj: Reloj,
      ) => new FirmarUC(ctxGw, repo, idem, sm, config, archivos, vouchers, reloj),
      inject: [CONTEXTO_GW, RESERVA_REPO, IDEMPOTENCIA_GW, ReservaStateMachine, CONFIG_GW, PUBLICO_ARCHIVO_GW, VOUCHER_GW, RELOJ],
    },
    {
      provide: ReportarPagoUC,
      useFactory: (
        ctxGw: ContextoGateway,
        sm: ReservaStateMachine,
        config: ConfiguracionGateway,
        archivos: ArchivoGateway,
        pagos: PagoGateway,
        reloj: Reloj,
      ) => new ReportarPagoUC(ctxGw, sm, config, archivos, pagos, reloj),
      inject: [CONTEXTO_GW, ReservaStateMachine, CONFIG_GW, PUBLICO_ARCHIVO_GW, PAGO_GW, RELOJ],
    },
  ],
})
export class PublicoModule {}
