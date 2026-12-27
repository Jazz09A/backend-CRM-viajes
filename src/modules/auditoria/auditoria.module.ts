import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppLog, AuditLog, EmailLog } from '../../database/entities';
import { AuditoriaController } from './auditoria.controller';
import { AuditoriaService } from './auditoria.service';
import { LogsService } from './logs.service';
import { APP_LOG } from '../../common/auditoria.port';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog, EmailLog, AppLog])],
  controllers: [AuditoriaController],
  // Enlace puerto → adaptador: APP_LOG = LogsService
  providers: [AuditoriaService, LogsService, { provide: APP_LOG, useExisting: LogsService }],
  exports: [AuditoriaService, LogsService, APP_LOG],
})
export class AuditoriaModule {}
