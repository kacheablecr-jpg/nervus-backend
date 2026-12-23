import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as nodemailer from 'nodemailer';
import { NERVUS_ENV } from '../config/env';
import type { NervusEnv } from '../config/env';
import { Documento } from '../entities/documento.entity';
import { Emisor } from '../entities/emisor.entity';
import { PdfService, nombreDocumento } from './pdf.service';
import { leerRespuesta } from './respuesta-hacienda';
import { tocaIntento } from './webhook.service';
import { mensajeDe } from '../common/errores-db';

const MAX_CORREOS = 5;

/** Envía al cliente el comprobante aceptado: PDF, XML firmado y respuesta de Hacienda. */
@Injectable()
export class CorreoService {
  private readonly logger = new Logger(CorreoService.name);
  private readonly transporte: nodemailer.Transporter | null;

  constructor(
    @Inject(NERVUS_ENV) private readonly env: NervusEnv,
    @InjectRepository(Documento) private readonly docs: Repository<Documento>,
    @InjectRepository(Emisor) private readonly emisores: Repository<Emisor>,
    private readonly pdf: PdfService,
  ) {
    const smtp = env.smtp;
    this.transporte = smtp
      ? nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
        })
      : null;
  }

  async enviarComprobante(
    doc: Documento,
    destino?: string,
  ): Promise<{ enviado: boolean; error?: string }> {
    const para = destino ?? doc.receptor?.correo;
    if (!para) {
      await this.docs.update(doc.id, { correoPendiente: false });
      return {
        enviado: false,
        error: 'El documento no tiene correo del cliente.',
      };
    }
    if (!this.transporte) {
      await this.docs.update(doc.id, {
        correoPendiente: false,
        correoError: 'El correo no está configurado en Nervus (SMTP).',
      });
      return {
        enviado: false,
        error: 'El correo no está configurado en Nervus (SMTP).',
      };
    }
    if (!destino && !tocaIntento(doc.correoIntentos, doc.updatedAt))
      return { enviado: false };

    const emisor = await this.emisores.findOne({ where: { id: doc.emisorId } });
    if (!emisor) return { enviado: false, error: 'El negocio no existe.' };
    const nombre = emisor.nombreComercial || emisor.razonSocial;
    const titulo = `${nombreDocumento(doc.tipo)} ${doc.consecutivo}`;
    try {
      const respuesta = leerRespuesta(doc.respuestaXml);
      await this.transporte.sendMail({
        from: { name: nombre, address: this.env.smtp!.from },
        replyTo: emisor.correo,
        to: para,
        subject: `${titulo} de ${nombre}`,
        text: `Adjuntamos su ${nombreDocumento(doc.tipo).toLowerCase()} ${doc.consecutivo}, aceptada por Hacienda.\n\nClave: ${doc.clave}\n\n${nombre}`,
        attachments: [
          {
            filename: `${doc.clave}.pdf`,
            content: await this.pdf.generar(doc, emisor),
          },
          {
            filename: `${doc.clave}.xml`,
            content: doc.xmlFirmado,
            contentType: 'application/xml',
          },
          ...(respuesta.xml
            ? [
                {
                  filename: `${doc.clave}-respuesta.xml`,
                  content: respuesta.xml,
                  contentType: 'application/xml',
                },
              ]
            : []),
        ],
      });
      await this.docs.update(doc.id, {
        correoPendiente: false,
        correoEnviadoAt: new Date(),
        correoError: null,
        correoIntentos: doc.correoIntentos + 1,
      });
      return { enviado: true };
    } catch (err) {
      const intentos = doc.correoIntentos + 1;
      const error = `No se pudo enviar el correo: ${mensajeDe(err)}`.slice(
        0,
        500,
      );
      this.logger.warn(`${doc.clave}: ${error}`);
      await this.docs.update(doc.id, {
        correoIntentos: intentos,
        correoError: error,
        correoPendiente: !destino && intentos < MAX_CORREOS,
      });
      return { enviado: false, error };
    }
  }
}
