import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { SALUD_PORT } from './application/ports';
import { TypeOrmSaludAdapter } from './infrastructure/typeorm-salud.adapter';

@Module({
  controllers: [HealthController],
  // Enlace puerto → adaptador
  providers: [{ provide: SALUD_PORT, useClass: TypeOrmSaludAdapter }],
})
export class HealthModule {}
