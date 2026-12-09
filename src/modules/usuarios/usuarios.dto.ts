import { IsArray, IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Rol } from '../../common/decorators/roles.decorator';

export class CrearUsuarioDto {
  @IsString()
  @IsNotEmpty()
  nombre!: string;

  @IsOptional()
  @IsString()
  apellido?: string;

  @IsArray()
  roles!: Rol[];
}

export class ActualizarUsuarioDto {
  @IsOptional()
  @IsString()
  nombre?: string;

  @IsOptional()
  @IsArray()
  roles?: Rol[];

  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}
