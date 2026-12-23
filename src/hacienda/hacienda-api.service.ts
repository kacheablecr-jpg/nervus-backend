import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { HaciendaEnv } from './tipos';
import { mensajeDe } from '../common/errores-db';

const URLS = {
  [HaciendaEnv.STAGING]: {
    token:
      'https://idp.comprobanteselectronicos.go.cr/auth/realms/rut-stag/protocol/openid-connect/token',
    recepcion:
      'https://api-sandbox.comprobanteselectronicos.go.cr/recepcion/v1/recepcion',
    clientId: 'api-stag',
  },
  [HaciendaEnv.PRODUCTION]: {
    token:
      'https://idp.comprobanteselectronicos.go.cr/auth/realms/rut/protocol/openid-connect/token',
    recepcion:
      'https://api.comprobanteselectronicos.go.cr/recepcion/v1/recepcion',
    clientId: 'api-prod',
  },
};

export interface HaciendaResponse {
  ind_estado: 'recibido' | 'procesando' | 'aceptado' | 'rechazado' | 'error';
  respuesta_xml?: string;
  mensaje?: string;
}

// Hacienda sandbox/prod usa guiones en los campos JSON
interface HaciendaRawResponse {
  'ind-estado'?: string;
  'respuesta-xml'?: string;
  'detalle-mensaje'?: string;
  ind_estado?: string;
  respuesta_xml?: string;
}

@Injectable()
export class HaciendaApiService {
  private readonly logger = new Logger(HaciendaApiService.name);

  constructor(private readonly http: HttpService) {}

  async getToken(
    env: HaciendaEnv,
    user: string,
    password: string,
  ): Promise<string> {
    const url = URLS[env].token;
    const params = new URLSearchParams({
      grant_type: 'password',
      client_id: URLS[env].clientId,
      // Un espacio pegado sin querer al copiar el usuario hace que Hacienda lo rechace
      username: user.trim(),
      password,
    });

    try {
      const res = await firstValueFrom(
        this.http.post(url, params.toString(), {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 15000,
        }),
      );
      return (res.data as { access_token: string }).access_token;
    } catch (err) {
      this.logger.error(`Error obteniendo token Hacienda: ${mensajeDe(err)}`);
      throw new Error(
        'No se pudo autenticar con Hacienda. Verifique usuario/contraseña ATV.',
      );
    }
  }

  async enviarComprobante(opts: {
    env: HaciendaEnv;
    token: string;
    clave: string;
    fecha: Date;
    emisorTipo: string;
    emisorCedula: string;
    receptorTipo?: string;
    receptorCedula?: string;
    /** Mensaje receptor: su número de 20 dígitos (la clave es la de la factura que se acepta o rechaza) */
    consecutivoReceptor?: string;
    xmlB64: string;
  }): Promise<{ status: number; causa?: string }> {
    const url = URLS[opts.env].recepcion;
    const body: Record<string, any> = {
      clave: opts.clave,
      fecha: opts.fecha.toISOString(),
      emisor: {
        tipoIdentificacion: opts.emisorTipo,
        numeroIdentificacion: opts.emisorCedula.replace(/\D/g, ''),
      },
      comprobanteXml: opts.xmlB64,
    };

    if (opts.receptorCedula) {
      body.receptor = {
        tipoIdentificacion: opts.receptorTipo ?? '01',
        numeroIdentificacion: opts.receptorCedula.replace(/\D/g, ''),
      };
    }

    if (opts.consecutivoReceptor)
      body.consecutivoReceptor = opts.consecutivoReceptor;

    const res = await firstValueFrom(
      this.http.post(url, body, {
        headers: {
          Authorization: `Bearer ${opts.token}`,
          'Content-Type': 'application/json',
        },
        timeout: 20000,
        validateStatus: () => true,
      }),
    );

    const causa = res.headers?.['x-error-cause'] as string | undefined;
    this.logger.log(
      `Hacienda envío → clave ${opts.clave} → HTTP ${res.status}${causa ? ` (${causa})` : ''}`,
    );
    return { status: res.status, causa };
  }

  async consultarEstado(
    env: HaciendaEnv,
    token: string,
    clave: string,
  ): Promise<HaciendaResponse> {
    const url = `${URLS[env].recepcion}/${clave}`;
    const res = await firstValueFrom(
      this.http.get(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000,
        validateStatus: () => true,
      }),
    );

    this.logger.log(`Hacienda consulta → clave ${clave} → HTTP ${res.status}`);
    // Hacienda en producción responde 400 (no 404) por una clave que nunca recibió, con la causa en
    // el encabezado X-Error-Cause y el cuerpo vacío: también es "no encontrada" (se puede enviar).
    if (res.status === 404 || (res.status === 400 && !res.data)) {
      if (res.status === 400)
        this.logger.warn(
          `Hacienda consulta ${clave}: 400 sin cuerpo (${res.headers?.['x-error-cause'] ?? 'sin causa'}) → no recibida`,
        );
      return {
        ind_estado: 'error',
        mensaje: 'Clave no encontrada en Hacienda',
      };
    }

    const raw = res.data as HaciendaRawResponse;
    // Hacienda usa guiones en los campos: ind-estado, respuesta-xml
    const indEstado = raw['ind-estado'] ?? raw['ind_estado'];
    const respXml = raw['respuesta-xml'] ?? raw['respuesta_xml'];
    const detalle = raw['detalle-mensaje'];

    if (!indEstado)
      return {
        ind_estado: 'error',
        mensaje: `Respuesta inesperada HTTP ${res.status}: ${JSON.stringify(res.data)}`,
      };

    return {
      ind_estado: indEstado as HaciendaResponse['ind_estado'],
      respuesta_xml: respXml,
      mensaje: detalle,
    };
  }
}
