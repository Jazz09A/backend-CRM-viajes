import { Module } from '@nestjs/common';
import { ReportesController } from './reportes.controller';
import { ReportesService } from './reportes.service';
import { ReportesUC } from './application/reportes';
import { REPORTES_REPO, type ReportesRepository } from './application/ports';
import { TypeOrmReportesRepository } from './infrastructure/typeorm-reportes.repository';

@Module({
  controllers: [ReportesController],
  providers: [
    ReportesService,
    // Enlace puerto → adaptador
    { provide: REPORTES_REPO, useClass: TypeOrmReportesRepository },
    {
      provide: ReportesUC,
      useFactory: (repo: ReportesRepository) => new ReportesUC(repo),
      inject: [REPORTES_REPO],
    },
  ],
})
export class ReportesModule {}
