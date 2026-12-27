import { Global, Module } from '@nestjs/common';
import { OUTBOX_PORT } from './outbox.port';
import { TypeOrmOutboxPublisher } from './infrastructure/typeorm-outbox.publisher';
import { OutboxLegacy } from './infrastructure/outbox.legacy';

@Global()
@Module({
  // Enlace puerto → adaptador (global); OutboxLegacy es el camino flag-off
  providers: [OutboxLegacy, { provide: OUTBOX_PORT, useClass: TypeOrmOutboxPublisher }],
  exports: [OUTBOX_PORT, OutboxLegacy],
})
export class OutboxModule {}
