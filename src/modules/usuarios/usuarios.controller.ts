import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { UsuariosService } from './usuarios.service';
import { ActualizarUsuarioDto, CrearUsuarioDto } from './usuarios.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, UsuarioActual } from '../../common/decorators/current-user.decorator';

@Controller('usuarios')
@Roles('superadmin', 'administrador')
export class UsuariosController {
  constructor(private readonly service: UsuariosService) {}

  @Get()
  listar() {
    return this.service.listar();
  }

  @Post()
  crear(@Body() dto: CrearUsuarioDto, @CurrentUser() user: UsuarioActual) {
    return this.service.crear(dto, { id: user.id, roles: user.roles });
  }

  @Patch(':id')
  actualizar(
    @Param('id') id: string,
    @Body() dto: ActualizarUsuarioDto,
    @CurrentUser() user: UsuarioActual,
  ) {
    return this.service.actualizar(id, dto, { id: user.id, roles: user.roles });
  }

  @Post(':id/reset-password')
  resetPassword(@Param('id') id: string, @CurrentUser() user: UsuarioActual) {
    return this.service.resetPassword(id, { id: user.id, roles: user.roles });
  }
}
