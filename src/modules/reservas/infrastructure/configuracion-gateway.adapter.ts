import { Injectable } from '@nestjs/common';
import { ConfiguracionService } from '../../configuracion/configuracion.service';
import type { ConfiguracionGateway } from '../application/ports';

@Injectable()
export class ConfiguracionGatewayAdapter implements ConfiguracionGateway {
  constructor(private readonly config: ConfiguracionService) {}

  obtener(clave: string) {
    return this.config.obtener(clave);
  }

  obtenerOpcional(clave: string) {
    return this.config.obtenerOpcional(clave);
  }
}
