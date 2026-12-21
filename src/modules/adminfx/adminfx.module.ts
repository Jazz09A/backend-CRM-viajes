import { Module } from '@nestjs/common';
import { AdminFxController } from './adminfx.controller';
import { AdminFxService } from './adminfx.service';
import { DashboardUC } from './application/dashboard';
import { CrearReservaAdminUC } from './application/crear-reserva-admin';
import { DASHBOARD_GW, RESERVA_ADMIN_OPS, type DashboardGateway } from './application/ports';
import { TypeOrmDashboardGateway } from './infrastructure/typeorm-dashboard.gateway';
import { LazyReservaAdminOps } from './infrastructure/lazy-reserva-admin.ops';
import { RELOJ, type Reloj } from '../../common/reloj';
import { ConfiguracionModule } from '../configuracion/configuracion.module';
import { CatalogoModule } from '../catalogo/catalogo.module';
import { CuposModule } from '../cupos/cupos.module';
import { FechasModule } from '../fechas/fechas.module';
import { PagosModule } from '../pagos/pagos.module';
import { ReservasModule } from '../reservas/reservas.module';
import { ToursModule } from '../tours/tours.module';
import { ArchivosModule } from '../archivos/archivos.module';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { VouchersModule } from '../vouchers/vouchers.module';

@Module({
  imports: [
    ConfiguracionModule,
    CatalogoModule,
    CuposModule,
    FechasModule,
    PagosModule,
    ReservasModule,
    ToursModule,
    ArchivosModule,
    UsuariosModule,
    VouchersModule,
  ],
  controllers: [AdminFxController],
  providers: [
    AdminFxService,
    { provide: DASHBOARD_GW, useClass: TypeOrmDashboardGateway },
    {
      provide: DashboardUC,
      useFactory: (gw: DashboardGateway, reloj: Reloj) => new DashboardUC(gw, reloj),
      inject: [DASHBOARD_GW, RELOJ],
    },
    { provide: RESERVA_ADMIN_OPS, useClass: LazyReservaAdminOps },
    {
      provide: CrearReservaAdminUC,
      useFactory: (ops: LazyReservaAdminOps) => new CrearReservaAdminUC(ops),
      inject: [RESERVA_ADMIN_OPS],
    },
  ],
})
export class AdminFxModule {}
