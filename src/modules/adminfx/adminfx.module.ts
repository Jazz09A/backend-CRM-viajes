import { Module } from '@nestjs/common';
import { AdminFxController } from './adminfx.controller';
import { AdminFxService } from './adminfx.service';
import { DashboardUC } from './application/dashboard';
import { CrearReservaAdminUC } from './application/crear-reserva-admin';
import { CrudToursUC } from './application/crud-tours';
import { CrudFechasUC } from './application/crud-fechas';
import { PagosAdminUC } from './application/pagos-admin';
import { CATALOGO_ADMIN_OPS, DASHBOARD_GW, PAGOS_ADMIN_OPS, RESERVA_ADMIN_OPS, type DashboardGateway } from './application/ports';
import { TypeOrmDashboardGateway } from './infrastructure/typeorm-dashboard.gateway';
import { LazyReservaAdminOps } from './infrastructure/lazy-reserva-admin.ops';
import { LazyCatalogoAdminOps } from './infrastructure/lazy-catalogo-admin.ops';
import { LazyPagosAdminOps } from './infrastructure/lazy-pagos-admin.ops';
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
    { provide: CATALOGO_ADMIN_OPS, useClass: LazyCatalogoAdminOps },
    {
      provide: CrudToursUC,
      useFactory: (ops: LazyCatalogoAdminOps) => new CrudToursUC(ops),
      inject: [CATALOGO_ADMIN_OPS],
    },
    {
      provide: CrudFechasUC,
      useFactory: (ops: LazyCatalogoAdminOps) => new CrudFechasUC(ops),
      inject: [CATALOGO_ADMIN_OPS],
    },
    { provide: PAGOS_ADMIN_OPS, useClass: LazyPagosAdminOps },
    {
      provide: PagosAdminUC,
      useFactory: (ops: LazyPagosAdminOps) => new PagosAdminUC(ops),
      inject: [PAGOS_ADMIN_OPS],
    },
  ],
})
export class AdminFxModule {}
