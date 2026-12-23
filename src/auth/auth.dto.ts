import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Rol } from '../entities/usuario.entity';

export class LoginDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'El usuario es obligatorio.' })
  @MaxLength(100)
  username: string;
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'La contraseña es obligatoria.' })
  @MaxLength(200)
  password: string;
}

const CLAVE_SEGURA = /^(?=.*[a-zA-Z])(?=.*\d).{12,}$/;
const MENSAJE_CLAVE =
  'La contraseña debe tener al menos 12 caracteres, con letras y números.';

export class CambiarClaveDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Escriba su contraseña actual.' })
  actual: string;
  @ApiProperty()
  @IsString()
  @Matches(CLAVE_SEGURA, { message: MENSAJE_CLAVE })
  nueva: string;
}

export class CrearUsuarioDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[a-zA-Z0-9._-]{3,100}$/, {
    message:
      'El usuario solo lleva letras, números, punto, guion y guion bajo (3 a 100).',
  })
  username: string;
  @ApiProperty()
  @IsString()
  @MinLength(2, { message: 'Escriba el nombre de la persona.' })
  @MaxLength(100)
  nombre: string;
  @ApiProperty()
  @IsString()
  @Matches(CLAVE_SEGURA, { message: MENSAJE_CLAVE })
  password: string;
  @ApiProperty({ enum: ['admin', 'negocio'] })
  @IsIn(['admin', 'negocio'], { message: 'El rol debe ser admin o negocio.' })
  role: Rol;
  @ApiPropertyOptional({
    description: 'Obligatorio para un usuario de negocio',
  })
  @IsOptional()
  @IsInt()
  emisorId?: number;
}

export class EditarUsuarioDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nombre?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CLAVE_SEGURA, { message: MENSAJE_CLAVE })
  password?: string;
}
