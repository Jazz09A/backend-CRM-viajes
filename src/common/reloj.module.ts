import { Global, Module } from '@nestjs/common';
import { RELOJ, SystemClock } from './reloj';

@Global()
@Module({
  // Enlace puerto → adaptador (global)
  providers: [{ provide: RELOJ, useClass: SystemClock }],
  exports: [RELOJ],
})
export class RelojModule {}
