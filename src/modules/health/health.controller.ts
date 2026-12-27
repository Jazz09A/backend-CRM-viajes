import { Controller, Get, Inject } from '@nestjs/common';
import { Public } from '../../common/decorators/roles.decorator';
import { ApiHttpException } from '../../common/errors-http';
import { SALUD_PORT, type SaludPort } from './application/ports';

@Controller()
export class HealthController {
  constructor(@Inject(SALUD_PORT) private readonly salud: SaludPort) {}

  @Public()
  @Get('health')
  health() {
    return { estado: 'ok', timestamp: new Date().toISOString() };
  }

  @Public()
  @Get('ready')
  async ready() {
    try {
      await this.salud.ping();
      return { estado: 'listo', db: 'ok' };
    } catch {
      throw new ApiHttpException(503, 'NO_LISTO', 'El servicio no está listo');
    }
  }
}
