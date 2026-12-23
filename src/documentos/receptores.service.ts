import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Receptor } from '../entities/receptor.entity';
import { errorDeBase } from '../common/errores-db';
import { ReceptorDto } from './documentos.dto';

export class GuardarReceptorDto {
  @ApiProperty({ enum: ['01', '02', '03', '04', '05'] })
  @IsIn(['01', '02', '03', '04', '05'], {
    message: 'El tipo de identificación debe ser 01, 02, 03, 04 o 05.',
  })
  tipoId: '01' | '02' | '03' | '04' | '05';
  @ApiProperty()
  @Matches(/^[A-Za-z0-9]{9,20}$/, {
    message: 'La identificación lleva de 9 a 20 caracteres, sin guiones.',
  })
  identificacion: string;
  @ApiProperty()
  @IsString()
  @MinLength(2, { message: 'Escriba el nombre del cliente.' })
  @MaxLength(100)
  nombre: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail({}, { message: 'El correo no tiene un formato válido.' })
  @MaxLength(160)
  correo?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{8}$/, { message: 'El teléfono lleva 8 dígitos.' })
  telefono?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'La actividad lleva 6 dígitos.' })
  actividad?: string;
}
export class EditarReceptorDto extends PartialType(GuardarReceptorDto) {}

/** Clientes de cada negocio, para emitir facturas sin volver a escribir sus datos. */
@Injectable()
export class ReceptoresService {
  constructor(
    @InjectRepository(Receptor)
    private readonly receptores: Repository<Receptor>,
  ) {}

  async listar(emisorId: number, buscar?: string, pagina = 1, porPagina = 50) {
    const qb = this.receptores
      .createQueryBuilder('r')
      .where('r.emisorId = :emisorId', { emisorId });
    if (buscar?.trim())
      qb.andWhere('(r.nombre ILIKE :b OR r.identificacion LIKE :b)', {
        b: `%${buscar.trim().replace(/[%_]/g, '')}%`,
      });
    const tam = Math.min(Math.max(porPagina, 1), 200);
    const [data, total] = await qb
      .orderBy('r.nombre', 'ASC')
      .skip((Math.max(pagina, 1) - 1) * tam)
      .take(tam)
      .getManyAndCount();
    return { data, total, pagina: Math.max(pagina, 1), porPagina: tam };
  }

  crear(emisorId: number, dto: GuardarReceptorDto) {
    return this.receptores
      .save(
        this.receptores.create({
          emisorId,
          ...dto,
          correo: dto.correo ?? null,
          telefono: dto.telefono ?? null,
          actividad: dto.actividad ?? null,
        }),
      )
      .catch((e) => errorDeBase(e, 'crearReceptor'));
  }

  async editar(emisorId: number, id: number, dto: EditarReceptorDto) {
    if (!(await this.receptores.exists({ where: { id, emisorId } })))
      throw new NotFoundException('El cliente no fue encontrado.');
    await this.receptores
      .update({ id, emisorId }, dto)
      .catch((e) => errorDeBase(e, 'editarReceptor'));
    return this.receptores.findOne({ where: { id, emisorId } });
  }

  /** Al emitir una factura se guarda o actualiza el cliente con lo último que mandó el sistema de venta. */
  async recordar(emisorId: number, r: ReceptorDto): Promise<void> {
    await this.receptores.query(
      `INSERT INTO nervus_receptores (emisor_id, tipo_id, identificacion, nombre, correo, actividad) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (emisor_id, tipo_id, identificacion) DO UPDATE SET nombre = EXCLUDED.nombre,
         correo = COALESCE(EXCLUDED.correo, nervus_receptores.correo), actividad = COALESCE(EXCLUDED.actividad, nervus_receptores.actividad), updated_at = now()`,
      [
        emisorId,
        r.tipoId,
        r.identificacion,
        r.nombre,
        r.correo ?? null,
        r.actividad ?? null,
      ],
    );
  }
}
