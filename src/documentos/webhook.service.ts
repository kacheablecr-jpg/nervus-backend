import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHmac } from 'crypto';
import { firstValueFrom } from 'rxjs';
import { Documento } from '../entities/documento.entity';
import { ApiKey } from '../entities/api-key.entity';
import { SecretBox } from '../common/secret-box';
import { mensajeDe } from '../common/errores-db';

const MAX_AVISOS = 8;

/** Espera entre avisos fallidos: 30 s, 1 min, 2 min… hasta 1 hora. */
export const esperaAviso = (intentos: number) =>
  Math.min(30_000 * 2 ** Math.max(intentos - 1, 0), 3_600_000);

/** Le toca otro intento si ya pasó la espera desde el último fallo. */
export const tocaIntento = (
  intentos: number,
  ultimoCambio: Date,
  ahora = Date.now(),
) => intentos === 0 || ahora - ultimoCambio.getTime() >= esperaAviso(intentos);

/** Firma del aviso: HMAC-SHA256 de "<t>.<cuerpo>" con el secreto de la llave. */
export function firmarAviso(
  secreto: string,
  marca: number,
  cuerpo: string,
): string {
  return `t=${marca},v1=${createHmac('sha256', secreto).update(`${marca}.${cuerpo}`).digest('hex')}`;
}

/** Avisa al sistema del proveedor cada vez que un documento queda aceptado, rechazado o en error. */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    @InjectRepository(Documento) private readonly docs: Repository<Documento>,
    @InjectRepository(ApiKey) private readonly llaves: Repository<ApiKey>,
    private readonly http: HttpService,
    private readonly box: SecretBox,
  ) {}

  async avisar(doc: Documento): Promise<void> {
    if (!tocaIntento(doc.webhookIntentos, doc.updatedAt)) return;
    const llave = doc.apiKeyId
      ? await this.llaves.findOne({ where: { id: doc.apiKeyId } })
      : null;
    if (!llave?.webhookUrl || !llave.webhookSecretoEnc || !llave.activa) {
      await this.docs.update(doc.id, { webhookPendiente: false });
      return;
    }
    const cuerpo = JSON.stringify({
      evento: 'documento.estado',
      referencia: doc.referencia,
      tipo: doc.tipo,
      clave: doc.clave,
      consecutivo: doc.consecutivo,
      estado: doc.estado,
      mensaje: doc.estado === 'error' ? doc.ultimoError : doc.mensajeHacienda,
      fecha: new Date().toISOString(),
    });
    const marca = Math.floor(Date.now() / 1000);
    try {
      const res = await firstValueFrom(
        this.http.post(llave.webhookUrl, cuerpo, {
          headers: {
            'Content-Type': 'application/json',
            'X-Nervus-Firma': firmarAviso(
              this.box.decrypt(llave.webhookSecretoEnc),
              marca,
              cuerpo,
            ),
          },
          timeout: 10_000,
          maxRedirects: 0,
          validateStatus: () => true,
        }),
      );
      if (res.status >= 200 && res.status < 300) {
        await this.docs.update(doc.id, {
          webhookPendiente: false,
          webhookIntentos: doc.webhookIntentos + 1,
        });
        return;
      }
      await this.falloAviso(doc, `HTTP ${res.status}`);
    } catch (err) {
      await this.falloAviso(doc, mensajeDe(err));
    }
  }

  private async falloAviso(doc: Documento, motivo: string) {
    const intentos = doc.webhookIntentos + 1;
    this.logger.warn(
      `Aviso de ${doc.clave} falló (${intentos}/${MAX_AVISOS}): ${motivo}`,
    );
    await this.docs.update(doc.id, {
      webhookIntentos: intentos,
      webhookPendiente: intentos < MAX_AVISOS,
    });
  }
}
