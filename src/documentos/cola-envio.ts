import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Documento } from '../entities/documento.entity';
import { Emisor } from '../entities/emisor.entity';
import { EmisoresService } from '../emisores/emisores.service';
import { HaciendaApiService } from '../hacienda/hacienda-api.service';
import { CorreoService } from './correo.service';
import { WebhookService } from './webhook.service';
import {
  MAX_INTENTOS,
  esperaConsulta,
  esperaReintento,
  leerRespuesta,
} from './respuesta-hacienda';
import { mensajeDe } from '../common/errores-db';

const CICLO_MS = 15_000;
const LOTE = 20;
/** Hacienda da tokens de 5 minutos: se reusan 4 */
const TOKEN_MS = 4 * 60_000;

/**
 * Cola de envío a Hacienda. Toma los documentos con UPDATE … FOR UPDATE SKIP LOCKED, así dos servidores no
 * mandan el mismo. El estado solo pasa a aceptado o rechazado con la respuesta real de Hacienda.
 */
@Injectable()
export class ColaEnvio implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ColaEnvio.name);
  private timer: NodeJS.Timeout | null = null;
  private corriendo = false;
  private otraVuelta = false;
  private readonly tokens = new Map<number, { token: string; vence: number }>();

  constructor(
    @InjectRepository(Documento) private readonly docs: Repository<Documento>,
    private readonly ds: DataSource,
    private readonly emisores: EmisoresService,
    private readonly hacienda: HaciendaApiService,
    private readonly correo: CorreoService,
    private readonly webhook: WebhookService,
  ) {}

  onModuleInit() {
    if (process.env.NERVUS_COLA === 'apagada') return;
    this.timer = setInterval(() => void this.ciclo(), CICLO_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Procesa ya, sin esperar el próximo ciclo (por ejemplo, al recibir un documento). */
  despertar() {
    setImmediate(() => void this.ciclo());
  }

  async ciclo(): Promise<void> {
    if (this.corriendo) {
      this.otraVuelta = true;
      return;
    }
    this.corriendo = true;
    try {
      do {
        this.otraVuelta = false;
        await this.procesarHacienda();
        await this.procesarAvisos();
      } while (this.otraVuelta);
    } catch (err) {
      this.logger.error(`Cola: ${mensajeDe(err)}`);
    } finally {
      this.corriendo = false;
    }
  }

  private async procesarHacienda() {
    // Se reservan 2 minutos: si el servidor se cae a medio envío, el documento vuelve a la cola solo
    const filas: { id: number }[] = await this.ds.query(`
      UPDATE nervus_documentos SET proximo_intento = now() + interval '2 minutes'
       WHERE id IN (SELECT id FROM nervus_documentos
                     WHERE estado IN ('pendiente', 'enviado') AND proximo_intento <= now()
                     ORDER BY proximo_intento LIMIT ${LOTE} FOR UPDATE SKIP LOCKED)
      RETURNING id`);
    for (const { id } of filas) {
      const doc = await this.docs.findOne({ where: { id } });
      if (!doc) continue;
      try {
        if (doc.estado === 'pendiente') await this.enviar(doc);
        else await this.consultar(doc);
      } catch (err) {
        this.logger.error(`Documento ${doc.clave}: ${mensajeDe(err)}`);
        await this.fallo(doc, mensajeDe(err));
      }
    }
    if (filas.length === LOTE) this.otraVuelta = true;
  }

  private async enviar(doc: Documento) {
    const emisor = await this.emisores.buscar(doc.emisorId);
    const token = await this.token(emisor);
    const respuesta = await this.hacienda.enviarComprobante({
      env: emisor.ambiente,
      token,
      clave: doc.clave,
      fecha: doc.fechaEmision,
      emisorTipo: emisor.tipoId,
      emisorCedula: emisor.cedula,
      receptorTipo: doc.receptor?.tipoId,
      receptorCedula: doc.receptor?.identificacion,
      xmlB64: Buffer.from(doc.xmlFirmado, 'utf8').toString('base64'),
    });
    const causa = respuesta.causa ?? '';
    if (
      respuesta.status === 202 ||
      respuesta.status === 200 ||
      /ya.*(recibid|existe)/i.test(causa)
    ) {
      await this.docs.update(doc.id, {
        estado: 'enviado',
        enviadoAt: doc.enviadoAt ?? new Date(),
        proximoIntento: new Date(Date.now() + 15_000),
        ultimoError: null,
      });
      return;
    }
    if (respuesta.status === 401 || respuesta.status === 403) {
      this.tokens.delete(emisor.id);
      return this.fallo(doc, 'Hacienda no aceptó la sesión. Se reintenta.');
    }
    if (respuesta.status === 400) {
      // Hacienda rechazó el documento en la recepción (estructura, fecha, cédula…): reintentar daría lo mismo
      return this.quedarEnError(
        doc,
        `Hacienda no recibió el documento: ${causa || 'datos inválidos'}`,
      );
    }
    return this.fallo(
      doc,
      `Hacienda respondió ${respuesta.status}${causa ? `: ${causa}` : ''}. Se reintenta.`,
    );
  }

  private async consultar(doc: Documento) {
    const emisor = await this.emisores.buscar(doc.emisorId);
    const token = await this.token(emisor);
    const estado = await this.hacienda.consultarEstado(
      emisor.ambiente,
      token,
      doc.clave,
    );
    const enviadoHace = Date.now() - (doc.enviadoAt?.getTime() ?? Date.now());

    if (estado.ind_estado === 'aceptado' || estado.ind_estado === 'rechazado') {
      const respuesta = leerRespuesta(estado.respuesta_xml);
      const aceptado = estado.ind_estado === 'aceptado';
      await this.docs.update(doc.id, {
        estado: aceptado ? 'aceptado' : 'rechazado',
        respuestaXml: estado.respuesta_xml ?? null,
        mensajeHacienda: respuesta.detalle ?? estado.mensaje ?? null,
        resueltoAt: new Date(),
        proximoIntento: null,
        correoPendiente: aceptado && !!doc.receptor?.correo,
        webhookPendiente: doc.apiKeyId != null,
      });
      return;
    }
    if (estado.ind_estado === 'error' && enviadoHace > 5 * 60_000) {
      // Hacienda no tiene la clave: el envío no llegó, se manda de nuevo (misma clave y consecutivo)
      await this.docs.update(doc.id, {
        estado: 'pendiente',
        proximoIntento: new Date(),
        ultimoError: 'Hacienda no tenía el documento: se envía de nuevo.',
      });
      return;
    }
    await this.docs.update(doc.id, {
      proximoIntento: new Date(Date.now() + esperaConsulta(enviadoHace)),
    });
  }

  /** Falla pasajera (red, Hacienda caída, ATV): se reintenta con espera creciente. */
  private async fallo(doc: Documento, mensaje: string) {
    const intentos = doc.intentos + 1;
    if (intentos >= MAX_INTENTOS)
      return this.quedarEnError(
        doc,
        `${mensaje} (se agotaron los ${MAX_INTENTOS} intentos)`,
        intentos,
      );
    await this.docs.update(doc.id, {
      intentos,
      ultimoError: mensaje.slice(0, 2000),
      proximoIntento: new Date(Date.now() + esperaReintento(intentos)),
    });
  }

  private async quedarEnError(
    doc: Documento,
    mensaje: string,
    intentos = doc.intentos + 1,
  ) {
    await this.docs.update(doc.id, {
      estado: 'error',
      intentos,
      ultimoError: mensaje.slice(0, 2000),
      proximoIntento: null,
      webhookPendiente: doc.apiKeyId != null,
    });
  }

  private async token(emisor: Emisor): Promise<string> {
    const guardado = this.tokens.get(emisor.id);
    if (guardado && guardado.vence > Date.now()) return guardado.token;
    const credenciales = this.emisores.credenciales(emisor);
    const token = await this.hacienda.getToken(
      emisor.ambiente,
      credenciales.atvUsuario,
      credenciales.atvClave,
    );
    this.tokens.set(emisor.id, { token, vence: Date.now() + TOKEN_MS });
    return token;
  }

  /** Correos al cliente y avisos al sistema del proveedor, con reintentos. */
  private async procesarAvisos() {
    const correos = await this.docs.find({
      where: { correoPendiente: true },
      take: LOTE,
      order: { id: 'ASC' },
    });
    for (const doc of correos) await this.correo.enviarComprobante(doc);
    const avisos = await this.docs.find({
      where: { webhookPendiente: true },
      take: LOTE,
      order: { id: 'ASC' },
    });
    for (const doc of avisos) await this.webhook.avisar(doc);
  }
}
