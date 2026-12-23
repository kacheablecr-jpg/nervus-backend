import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const num = (campo: string) => ({ message: `${campo} debe ser un número.` });

export class ReceptorDto {
  @ApiProperty({
    enum: ['01', '02', '03', '04', '05'],
    description: '01 física, 02 jurídica, 03 DIMEX, 04 NITE, 05 extranjero',
  })
  @IsIn(['01', '02', '03', '04', '05'], {
    message:
      'El tipo de identificación del cliente debe ser 01, 02, 03, 04 o 05.',
  })
  tipoId: '01' | '02' | '03' | '04' | '05';
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9]{9,20}$/, {
    message:
      'La identificación del cliente lleva de 9 a 20 caracteres, sin guiones.',
  })
  identificacion: string;
  @ApiProperty()
  @IsString()
  @MinLength(2, { message: 'Falta el nombre del cliente.' })
  @MaxLength(100)
  nombre: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail({}, { message: 'El correo del cliente no tiene un formato válido.' })
  @MaxLength(160)
  correo?: string;
  @ApiPropertyOptional({
    description: 'Actividad económica del cliente (6 dígitos)',
  })
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'La actividad del cliente lleva 6 dígitos.' })
  actividad?: string;
}

export class ImpuestoDto {
  @ApiProperty({
    description: 'Tarifa del IVA en %: 13, 8, 4, 2, 1 o 0 (exento)',
  })
  @IsNumber({}, num('La tarifa'))
  @IsIn([0, 1, 2, 4, 8, 13], {
    message: 'La tarifa debe ser 13, 8, 4, 2, 1 o 0.',
  })
  tarifa: number;
}

export class LineaDto {
  @ApiProperty({ description: 'Código CABYS (13 dígitos)' })
  @Matches(/^\d{13}$/, { message: 'El CABYS lleva 13 dígitos.' })
  cabys: string;
  @ApiPropertyOptional({ description: 'Código interno del artículo' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  codigo?: string;
  @ApiProperty()
  @IsString()
  @MinLength(1, { message: 'Falta la descripción de una línea.' })
  @MaxLength(200)
  descripcion: string;
  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 }, num('La cantidad'))
  @Min(0.001)
  @Max(9_999_999)
  cantidad: number;
  @ApiProperty({
    description: 'Unidad de medida de Hacienda: Unid, Sp, kg, L, m, h, etc.',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9%³²]{1,15}$/, {
    message: 'La unidad de medida no es válida.',
  })
  unidad: string;
  @ApiProperty({ description: 'Precio unitario sin impuesto' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 5 }, num('El precio'))
  @Min(0.00001)
  precioUnitario: number;
  @ApiPropertyOptional({ description: 'Descuento de la línea, en monto' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 5 }, num('El descuento'))
  @Min(0)
  descuento?: number;
  @ApiPropertyOptional({
    type: ImpuestoDto,
    description: 'Sin impuesto = no sujeto. Tarifa 0 = exento.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ImpuestoDto)
  impuesto?: ImpuestoDto | null;
}

export class MedioPagoDto {
  @ApiProperty({
    description:
      '01 efectivo, 02 tarjeta, 03 cheque, 04 transferencia, 05 terceros, 06 SINPE Móvil, 07 plataforma digital, 99 otro',
  })
  @Matches(/^(0[1-7]|99)$/, {
    message: 'El medio de pago debe ser 01 a 07 o 99.',
  })
  codigo: string;
  @ApiPropertyOptional({
    description: 'Obligatorio si hay más de un medio de pago',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, num('El monto del medio de pago'))
  @Min(0)
  monto?: number;
  @ApiPropertyOptional({
    description: 'Descripción, obligatoria con el código 99',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  otro?: string;
}

export class MonedaDto {
  @ApiProperty({ enum: ['CRC', 'USD', 'EUR'] })
  @IsIn(['CRC', 'USD', 'EUR'], {
    message: 'La moneda debe ser CRC, USD o EUR.',
  })
  codigo: string;
  @ApiProperty({ description: 'Tipo de cambio a colones (1 en colones)' })
  @Type(() => Number)
  @IsNumber({}, num('El tipo de cambio'))
  @Min(1)
  @Max(100_000)
  tipoCambio: number;
}

export class DocReferenciaDto {
  @ApiProperty({
    description: 'Clave (50 dígitos) del comprobante que se corrige',
  })
  @Matches(/^\d{50}$/, { message: 'La clave de referencia lleva 50 dígitos.' })
  clave: string;
  @ApiProperty({
    enum: ['01', '02', '03', '04', '06'],
    description:
      '01 anula, 02 corrige texto, 03 corrige monto, 04 referencia, 06 devolución',
  })
  @IsIn(['01', '02', '03', '04', '06'], {
    message: 'El código de referencia debe ser 01, 02, 03, 04 o 06.',
  })
  codigo: '01' | '02' | '03' | '04' | '06';
  @ApiProperty()
  @IsString()
  @MinLength(3, { message: 'Escriba la razón de la nota.' })
  @MaxLength(180)
  razon: string;
}

export class CrearDocumentoDto {
  @ApiProperty({
    description:
      'Número del documento en su sistema. El mismo número no se emite dos veces.',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._\-/]{1,60}$/, {
    message:
      'La referencia lleva de 1 a 60 caracteres (letras, números, punto, guion, barra).',
  })
  referencia: string;
  @ApiProperty({ enum: ['FE', 'TE', 'NC', 'ND'] })
  @IsIn(['FE', 'TE', 'NC', 'ND'], {
    message: 'El tipo debe ser FE, TE, NC o ND.',
  })
  tipo: 'FE' | 'TE' | 'NC' | 'ND';
  @ApiPropertyOptional({
    type: ReceptorDto,
    description: 'Obligatorio en FE, NC y ND',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ReceptorDto)
  receptor?: ReceptorDto;
  @ApiPropertyOptional({
    enum: ['01', '02'],
    description: '01 contado, 02 crédito',
  })
  @IsOptional()
  @IsIn(['01', '02'], {
    message: 'La condición de venta debe ser 01 (contado) o 02 (crédito).',
  })
  condicionVenta?: '01' | '02';
  @ApiPropertyOptional({ description: 'Días de crédito (con condición 02)' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, num('El plazo'))
  @Min(1)
  @Max(999)
  plazoCredito?: number;
  @ApiPropertyOptional({ type: MonedaDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MonedaDto)
  moneda?: MonedaDto;
  @ApiProperty({ type: [MedioPagoDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'Indique al menos un medio de pago.' })
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => MedioPagoDto)
  mediosPago: MedioPagoDto[];
  @ApiProperty({ type: [LineaDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'El documento necesita al menos una línea.' })
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => LineaDto)
  lineas: LineaDto[];
  @ApiPropertyOptional({
    description: 'Cargo de servicio (10 % de restaurante), en monto',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, num('El cargo de servicio'))
  @Min(0)
  cargoServicio?: number;
  @ApiPropertyOptional({ description: 'Propina voluntaria, en monto' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, num('La propina'))
  @Min(0)
  propina?: number;
  @ApiPropertyOptional({
    description:
      'Total que calculó su sistema: si no coincide con el de Nervus se rechaza (no se emite un monto distinto)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, num('El total'))
  @Min(0)
  totalEsperado?: number;
  @ApiPropertyOptional({
    type: DocReferenciaDto,
    description: 'Obligatorio en NC y ND',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => DocReferenciaDto)
  docReferencia?: DocReferenciaDto;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notas?: string;
}

export class LoteDocumentosDto {
  @ApiProperty({ type: [CrearDocumentoDto] })
  @IsArray()
  @ArrayMinSize(1, { message: 'El archivo no trae documentos.' })
  @ArrayMaxSize(500, {
    message: 'Se cargan como máximo 500 documentos por archivo.',
  })
  @ValidateNested({ each: true })
  @Type(() => CrearDocumentoDto)
  documentos: CrearDocumentoDto[];
}
