import { Global, Module } from '@nestjs/common';
import { RELOJ, SystemClock } from './reloj';

@Global()
@Module({
  providers: [{ provide: RELOJ, useClass: SystemClock }],
  exports: [RELOJ],
})
export class RelojModule {}
