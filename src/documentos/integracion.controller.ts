import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UnauthorizedException,
  UseGuards,
  Body,
  BadRequestException,
  NotFoundException,
  createParamDecorator,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { Response } from 'express';
import { ApiKey } from '../entities/api-key.entity';
import { Emisor } from '../entities/emisor.entity';
import { TipoDocumento } from '../entities/documento.entity';
import { EmisoresService, huellaDeLlave } from '../emisores/emisores.service';
import { CrearDocumentoDto } from './documentos.dto';
import { DocumentosService } from './documentos.service';
import { PdfService } from './pdf.service';
import { archivoPdf, archivoRespuesta, archivoXml } from './archivos';

export interface LlaveSesion {
  id: number;
  emisorId: number;
}

interface PedidoConLlave {
  headers: Record<string, string | string[] | undefined>;
  llave: LlaveSesion;
}

const LlaveActual = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): LlaveSesion =>
    ctx.switchToHttp().getRequest<PedidoConLlave>().llave,
);

/** Valida la llave del proveedor (X-Api-Key o Authorization: Bearer). Cada llave sirve para un solo negocio. */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    @InjectRepository(ApiKey) private readonly llaves: Repository<ApiKey>,
    @InjectRepository(Emisor) private readonly emisores: Repository<Emisor>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<PedidoConLlave>();
    const primero = (v: string | string[] | undefined) =>
      Array.isArray(v) ? v[0] : v;
    const valor =
      primero(req.headers['x-api-key']) ??
      (primero(req.headers.authorization) ?? '').replace(/^Bearer\s+/i, '');
    if (!valor || !/^nvs_(live|test)_[A-Za-z0-9_-]{20,}$/.test(valor))
      throw new UnauthorizedException(
        'Falta la llave de Nervus (encabezado X-Api-Key).',
      );
    const llave = await this.llaves.findOne({
      where: { huella: huellaDeLlave(valor), activa: true },
    });
    if (!llave)
      throw new UnauthorizedException(
        'La llave de Nervus no es válida o fue revocada.',
      );
    const emisor = await this.emisores.findOne({
      where: { id: llave.emisorId },
      select: { id: true, activo: true },
    });
    if (!emisor?.activo)
      throw new UnauthorizedException(
        'El negocio de esta llave está desactivado.',
      );
    if (!llave.ultimoUso || Date.now() - llave.ultimoUso.getTime() > 60_000) {
      await this.llaves.update(llave.id, { ultimoUso: new Date() });
    }
    req.llave = {
      id: llave.id,
      emisorId: llave.emisorId,
    } satisfies LlaveSesion;
    return true;
  }
}

/** API para el sistema de venta de un proveedor. Documentada en /api/docs. */
@ApiTags('Integración (proveedores)')
@ApiHeader({
  name: 'X-Api-Key',
  required: true,
  description: 'Llave que Nervus entrega para un negocio',
})
@Controller('v1/documentos')
@UseGuards(ApiKeyGuard)
export class IntegracionController {
  constructor(
    private readonly documentos: DocumentosService,
    private readonly emisores: EmisoresService,
    private readonly pdf: PdfService,
  ) {}

  @Post()
  @ApiOperation({
    summary:
      'Emitir un comprobante. 201 si es nuevo; 200 si esa referencia ya se había recibido con los mismos datos.',
  })
  async emitir(
    @LlaveActual() llave: LlaveSesion,
    @Body() dto: CrearDocumentoDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.documentos.emitir(llave.emisorId, dto, {
      origen: 'api',
      apiKeyId: llave.id,
    });
    res.status(r.repetido ? 200 : 201);
    return { ...r.documento, repetido: r.repetido };
  }

  @Get()
  @ApiOperation({ summary: 'Buscar por la referencia de su sistema' })
  async porReferencia(
    @LlaveActual() llave: LlaveSesion,
    @Query('tipo') tipo: string,
    @Query('referencia') referencia: string,
  ) {
    if (!['FE', 'TE', 'NC', 'ND'].includes(tipo) || !referencia)
      throw new BadRequestException(
        'Indique tipo (FE, TE, NC o ND) y referencia.',
      );
    const doc = await this.documentos.porReferencia(
      llave.emisorId,
      tipo as TipoDocumento,
      referencia,
    );
    if (!doc)
      throw new NotFoundException('No hay un documento con esa referencia.');
    return this.documentos.publico(doc);
  }

  @Get(':clave')
  @ApiOperation({ summary: 'Estado de un comprobante por su clave' })
  async estado(
    @LlaveActual() llave: LlaveSesion,
    @Param('clave') clave: string,
  ) {
    return this.documentos.publico(
      await this.documentos.porClave(llave.emisorId, clave),
    );
  }

  @Get(':clave/xml')
  async xml(
    @LlaveActual() llave: LlaveSesion,
    @Param('clave') clave: string,
  ): Promise<StreamableFile> {
    return archivoXml(await this.documentos.porClave(llave.emisorId, clave));
  }

  @Get(':clave/respuesta')
  async respuesta(
    @LlaveActual() llave: LlaveSesion,
    @Param('clave') clave: string,
  ): Promise<StreamableFile> {
    return archivoRespuesta(
      await this.documentos.porClave(llave.emisorId, clave),
    );
  }

  @Get(':clave/pdf')
  async pdfDoc(
    @LlaveActual() llave: LlaveSesion,
    @Param('clave') clave: string,
  ): Promise<StreamableFile> {
    const doc = await this.documentos.porClave(llave.emisorId, clave);
    return archivoPdf(
      doc,
      await this.pdf.generar(doc, await this.emisores.buscar(doc.emisorId)),
    );
  }
}
