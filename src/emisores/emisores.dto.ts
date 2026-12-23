import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  MaxLength,
} from 'class-validator';
import { HaciendaEnv } from '../hacienda/tipos';

export class CrearEmisorDto {
  @ApiProperty({
    description: 'Código corto del negocio (se le da al proveedor)',
  })
  @Matches(/^[a-z0-9-]{3,40}$/, {
    message: 'El código lleva solo minúsculas, números y guiones (3 a 40).',
  })
  codigo: string;
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'La razón social es obligatoria.' })
  @MaxLength(100)
  razonSocial: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  nombreComercial?: string;
  @ApiProperty({ enum: ['01', '02', '03', '04'] })
  @IsIn(['01', '02', '03', '04'], {
    message: 'Tipo de cédula: 01 física, 02 jurídica, 03 DIMEX, 04 NITE.',
  })
  tipoId: '01' | '02' | '03' | '04';
  @ApiProperty()
  @Matches(/^\d{9,12}$/, {
    message: 'La cédula lleva de 9 a 12 dígitos, sin guiones.',
  })
  cedula: string;
  @ApiProperty({
    description: 'Código de actividad económica de Hacienda (6 dígitos)',
  })
  @Matches(/^\d{6}$/, { message: 'La actividad económica lleva 6 dígitos.' })
  actividad: string;
  @ApiProperty()
  @IsEmail({}, { message: 'El correo no tiene un formato válido.' })
  @MaxLength(160)
  correo: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{8}$/, { message: 'El teléfono lleva 8 dígitos.' })
  telefono?: string;
  @ApiProperty()
  @Matches(/^[1-7]$/, { message: 'La provincia va de 1 a 7.' })
  provincia: string;
  @ApiProperty()
  @Matches(/^\d{2}$/, { message: 'El cantón lleva 2 dígitos.' })
  canton: string;
  @ApiProperty()
  @Matches(/^\d{2}$/, { message: 'El distrito lleva 2 dígitos.' })
  distrito: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{5}$/, { message: 'El barrio lleva 5 dígitos.' })
  barrio?: string;
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Escriba la dirección (otras señas).' })
  @MaxLength(250)
  otrasSenas: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{3}$/, { message: 'La sucursal lleva 3 dígitos.' })
  sucursal?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{5}$/, { message: 'La terminal lleva 5 dígitos.' })
  terminal?: string;
  @ApiPropertyOptional({ enum: HaciendaEnv })
  @IsOptional()
  @IsIn(Object.values(HaciendaEnv), {
    message: 'El ambiente es pruebas o produccion.',
  })
  ambiente?: HaciendaEnv;
}

/** La cédula, la sucursal y la terminal no se cambian: de ellas dependen los consecutivos ya emitidos. */
export class EditarEmisorDto extends PartialType(CrearEmisorDto) {}

export class CredencialesDto {
  @ApiPropertyOptional({ description: 'Usuario de ATV (API de comprobantes)' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  atvUsuario?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  atvClave?: string;
  @ApiPropertyOptional({ description: 'Certificado .p12 en base64' })
  @IsOptional()
  @IsString()
  @MaxLength(40_000)
  certificadoB64?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) pin?: string;
}

export class CrearApiKeyDto {
  @ApiProperty({
    description: 'Para quién es la llave (nombre del proveedor o sistema)',
  })
  @IsString()
  @IsNotEmpty({ message: 'Escriba para quién es la llave.' })
  @MaxLength(80)
  nombre: string;
  @ApiPropertyOptional({
    description: 'Dirección https a la que Nervus avisa cada cambio de estado',
  })
  @IsOptional()
  @IsUrl(
    { protocols: ['https'], require_protocol: true },
    { message: 'El aviso (webhook) debe ser una dirección https.' },
  )
  webhookUrl?: string;
}

export class EditarApiKeyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl(
    { protocols: ['https'], require_protocol: true },
    { message: 'El aviso (webhook) debe ser una dirección https.' },
  )
  webhookUrl?: string | null;
}
