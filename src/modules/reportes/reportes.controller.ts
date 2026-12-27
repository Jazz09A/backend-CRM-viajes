import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { ApiHttpException } from '../../common/errors-http';
import { ReportesService } from './reportes.service';

/** Reportes y dashboard (spec 6.7). Consultas agregadas portables. */
@Controller()
export class ReportesController {
  constructor(private readonly service: ReportesService) {}

  @Get('dashboard')
  @Roles('superadmin', 'administrador', 'operador', 'validador')
  dashboard() {
    return this.service.dashboard();
  }

  @Get('reportes/ocupacion')
  @Roles('superadmin', 'administrador', 'operador', 'guia')
  ocupacion(@Query('desde') desde?: string, @Query('hasta') hasta?: string) {
    return this.service.ocupacion(desde, hasta);
  }

  @Get('reportes/ventas')
  @Roles('superadmin', 'administrador')
  ventas(@Query('desde') _desde?: string, @Query('hasta') _hasta?: string) {
    // TODO: ingresos por dimensión (tour|fecha|metodo) — RF-11.4.
    throw ApiHttpException.noEncontrado('Reporte');
  }
}
