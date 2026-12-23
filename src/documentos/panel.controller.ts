import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsOptional } from 'class-validator';
import type { Response } from 'express';
import {
  JwtAuthGuard,
  Roles,
  RolesGuard,
  UsuarioActual,
  asegurarAcceso,
} from '../common/acceso';
import type { UsuarioSesion } from '../common/acceso';
import { EmisoresService } from '../emisores/emisores.service';
import { CrearDocumentoDto, LoteDocumentosDto } from './documentos.dto';
import { DocumentosService } from './documentos.service';
import { PdfService } from './pdf.service';
import { CorreoService } from './correo.service';
import { ReportesService } from './reportes.service';
import {
  EditarReceptorDto,
  GuardarReceptorDto,
  ReceptoresService,
} from './receptores.service';
import { archivoPdf, archivoRespuesta, archivoXml } from './archivos';

class ReenviarCorreoDto {
  @IsOptional()
  @IsEmail({}, { message: 'El correo no tiene un formato válido.' })
  correo?: string;
}

@ApiTags('Panel: documentos')
@ApiBearerAuth()
@Controller('emisores/:emisorId/documentos')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DocumentosPanelController {
  constructor(
    private readonly documentos: DocumentosService,
    private readonly emisores: EmisoresService,
    private readonly pdf: PdfService,
    private readonly correo: CorreoService,
  ) {}

  @Get()
  listar(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Query() q: Record<string, string>,
  ) {
    asegurarAcceso(user, emisorId);
    return this.documentos.listar(emisorId, {
      ...q,
      pagina: Number(q.pagina) || 1,
      porPagina: Number(q.porPagina) || 50,
    });
  }

  /** Factura hecha a mano en el panel. */
  @Post()
  async emitir(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Body() dto: CrearDocumentoDto,
  ) {
    asegurarAcceso(user, emisorId);
    return this.documentos.emitir(emisorId, dto, {
      origen: 'panel',
      usuarioId: user.id,
    });
  }

  /** Carga de un archivo (Excel o CSV ya leído en el panel): cada documento se emite por aparte y se informa uno por uno. */
  @Post('lote')
  @HttpCode(200)
  async lote(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Body() dto: LoteDocumentosDto,
  ) {
    asegurarAcceso(user, emisorId);
    const resultados: {
      referencia: string;
      ok: boolean;
      repetido?: boolean;
      documento?: unknown;
      error?: string;
    }[] = [];
    for (const doc of dto.documentos) {
      try {
        const r = await this.documentos.emitir(emisorId, doc, {
          origen: 'archivo',
          usuarioId: user.id,
        });
        resultados.push({
          referencia: doc.referencia,
          ok: true,
          repetido: r.repetido,
          documento: r.documento,
        });
      } catch (err) {
        const respuesta =
          err instanceof HttpException ? err.getResponse() : undefined;
        const mensaje: unknown =
          err instanceof HttpException
            ? typeof respuesta === 'object' &&
              respuesta &&
              'message' in respuesta
              ? respuesta.message
              : err.message
            : 'No se pudo emitir.';
        resultados.push({
          referencia: doc.referencia,
          ok: false,
          error: Array.isArray(mensaje) ? mensaje.join(' ') : String(mensaje),
        });
      }
    }
    return {
      emitidos: resultados.filter((r) => r.ok && !r.repetido).length,
      repetidos: resultados.filter((r) => r.repetido).length,
      conError: resultados.filter((r) => !r.ok).length,
      resultados,
    };
  }

  @Get(':id')
  async obtener(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    asegurarAcceso(user, emisorId);
    return this.documentos.publico(await this.documentos.obtener(emisorId, id));
  }

  @Get(':id/xml')
  async xml(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    asegurarAcceso(user, emisorId);
    return archivoXml(await this.documentos.obtener(emisorId, id));
  }

  @Get(':id/respuesta')
  async respuesta(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    asegurarAcceso(user, emisorId);
    return archivoRespuesta(await this.documentos.obtener(emisorId, id));
  }

  @Get(':id/pdf')
  async pdfDoc(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    asegurarAcceso(user, emisorId);
    const doc = await this.documentos.obtener(emisorId, id);
    return archivoPdf(
      doc,
      await this.pdf.generar(doc, await this.emisores.buscar(emisorId)),
    );
  }

  @Post(':id/correo')
  @HttpCode(200)
  async reenviar(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReenviarCorreoDto,
  ) {
    asegurarAcceso(user, emisorId);
    const doc = await this.documentos.obtener(emisorId, id);
    if (doc.estado !== 'aceptado')
      throw new HttpException(
        'Solo se envía por correo un comprobante aceptado por Hacienda.',
        400,
      );
    const destino = dto.correo ?? doc.receptor?.correo;
    if (!destino)
      throw new HttpException('Indique a qué correo enviarlo.', 400);
    const r = await this.correo.enviarComprobante(doc, destino);
    if (!r.enviado)
      throw new HttpException(r.error ?? 'No se pudo enviar el correo.', 502);
    return { enviado: true, correo: destino };
  }

  @Post(':id/reintentar')
  @Roles('admin')
  @HttpCode(200)
  reintentar(
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.documentos.reintentar(emisorId, id);
  }
}

@ApiTags('Panel: clientes')
@ApiBearerAuth()
@Controller('emisores/:emisorId/receptores')
@UseGuards(JwtAuthGuard)
export class ReceptoresController {
  constructor(private readonly receptores: ReceptoresService) {}

  @Get()
  listar(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Query('buscar') buscar?: string,
    @Query('pagina') pagina?: string,
  ) {
    asegurarAcceso(user, emisorId);
    return this.receptores.listar(emisorId, buscar, Number(pagina) || 1);
  }

  @Post()
  crear(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Body() dto: GuardarReceptorDto,
  ) {
    asegurarAcceso(user, emisorId);
    return this.receptores.crear(emisorId, dto);
  }

  @Patch(':id')
  editar(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EditarReceptorDto,
  ) {
    asegurarAcceso(user, emisorId);
    return this.receptores.editar(emisorId, id, dto);
  }
}

@ApiTags('Panel: reportes')
@ApiBearerAuth()
@Controller()
@UseGuards(JwtAuthGuard)
export class ReportesController {
  constructor(private readonly reportes: ReportesService) {}

  @Get('emisores/:emisorId/reportes/resumen')
  resumen(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    asegurarAcceso(user, emisorId);
    return this.reportes.resumen(emisorId, desde, hasta);
  }

  @Get('emisores/:emisorId/reportes/csv')
  async csv(
    @UsuarioActual() user: UsuarioSesion,
    @Param('emisorId', ParseIntPipe) emisorId: number,
    @Res({ passthrough: true }) res: Response,
    @Query('desde') desde?: string,
    @Query('hasta') hasta?: string,
  ) {
    asegurarAcceso(user, emisorId);
    const csv = await this.reportes.csv(emisorId, desde, hasta);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="comprobantes-${desde}-a-${hasta}.csv"`,
    );
    return csv;
  }

  /** El administrador ve las alertas de todos los negocios; un usuario de negocio, las del suyo. */
  @Get('alertas')
  alertas(@UsuarioActual() user: UsuarioSesion) {
    return this.reportes.alertas(
      user.role === 'admin' ? undefined : (user.emisorId ?? -1),
    );
  }
}
