import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Documento } from '../entities/documento.entity';
import { Emisor } from '../entities/emisor.entity';
import { ApiKey } from '../entities/api-key.entity';
import { Receptor } from '../entities/receptor.entity';
import { RolesGuard } from '../common/acceso';
import { EmisoresModule } from '../emisores/emisores.module';
import { DocumentosService } from './documentos.service';
import { ReceptoresService } from './receptores.service';
import { ColaEnvio } from './cola-envio';
import { CorreoService } from './correo.service';
import { WebhookService } from './webhook.service';
import { PdfService } from './pdf.service';
import { ReportesService } from './reportes.service';
import {
  DocumentosPanelController,
  ReceptoresController,
  ReportesController,
} from './panel.controller';
import { ApiKeyGuard, IntegracionController } from './integracion.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Documento, Emisor, ApiKey, Receptor]),
    EmisoresModule,
  ],
  providers: [
    DocumentosService,
    ReceptoresService,
    ColaEnvio,
    CorreoService,
    WebhookService,
    PdfService,
    ReportesService,
    ApiKeyGuard,
    RolesGuard,
  ],
  controllers: [
    DocumentosPanelController,
    ReceptoresController,
    ReportesController,
    IntegracionController,
  ],
})
export class DocumentosModule {}
