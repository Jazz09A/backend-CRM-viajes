import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppLog, AuditLog, EmailLog } from '../../database/entities';
import { AuditoriaController } from './auditoria.controller';
import { AuditoriaService } from './auditoria.service';
import { LogsService } from './logs.service';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog, EmailLog, AppLog])],
  controllers: [AuditoriaController],
  providers: [AuditoriaService, LogsService],
  exports: [AuditoriaService, LogsService],
})
export class AuditoriaModule {}
