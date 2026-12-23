import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { fechaCR, nombreDocumento } from './pdf.service';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
/** Documentos sin respuesta final después de este tiempo se muestran como atrasados */
const HORAS_ATRASO = 2;

function rango(desde?: string, hasta?: string): [string, string] {
  if (!desde || !hasta || !FECHA.test(desde) || !FECHA.test(hasta))
    throw new BadRequestException(
      'Indique las fechas desde y hasta (AAAA-MM-DD).',
    );
  if (desde > hasta)
    throw new BadRequestException(
      'La fecha desde no puede ser mayor que la fecha hasta.',
    );
  return [desde, hasta];
}

const DENTRO = `fecha_emision >= ($2::date)::timestamp AT TIME ZONE 'America/Costa_Rica'
            AND fecha_emision < (($3::date + 1)::timestamp AT TIME ZONE 'America/Costa_Rica')`;

/** Celda de CSV: entre comillas si lleva coma, comillas o salto; sin fórmulas que Excel ejecute. */
function celda(v: string | number | null): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface FilaCsv {
  fecha_emision: Date;
  tipo: string;
  consecutivo: string;
  clave: string;
  referencia: string;
  estado: string;
  cliente_id: string | null;
  cliente: string | null;
  moneda: string;
  tipo_cambio: string;
  total_impuesto: string;
  total_comprobante: string;
  mensaje_hacienda: string | null;
}

@Injectable()
export class ReportesService {
  constructor(private readonly ds: DataSource) {}

  /** Totales del período por tipo, estado y moneda. Las notas de crédito restan en el neto. */
  async resumen(emisorId: number, desde?: string, hasta?: string) {
    const [d, h] = rango(desde, hasta);
    const filas: {
      tipo: string;
      estado: string;
      moneda: string;
      cantidad: number;
      impuesto: string;
      total: string;
    }[] = await this.ds.query(
      `SELECT tipo, estado, moneda, count(*)::int AS cantidad, sum(total_impuesto) AS impuesto, sum(total_comprobante) AS total
         FROM nervus_documentos WHERE emisor_id = $1 AND ${DENTRO}
        GROUP BY tipo, estado, moneda ORDER BY tipo, estado, moneda`,
      [emisorId, d, h],
    );
    const aceptados = filas.filter((f) => f.estado === 'aceptado');
    const neto = (moneda: string, campo: 'impuesto' | 'total') =>
      Math.round(
        aceptados
          .filter((f) => f.moneda === moneda)
          .reduce(
            (s, f) => s + (f.tipo === 'NC' ? -1 : 1) * Number(f[campo]),
            0,
          ) * 100,
      ) / 100;
    const monedas = [...new Set(aceptados.map((f) => f.moneda))];
    return {
      desde: d,
      hasta: h,
      detalle: filas.map((f) => ({
        ...f,
        impuesto: Number(f.impuesto),
        total: Number(f.total),
      })),
      netoAceptado: monedas.map((m) => ({
        moneda: m,
        impuesto: neto(m, 'impuesto'),
        total: neto(m, 'total'),
      })),
    };
  }

  /** Lista de documentos del período en CSV (se abre en Excel). */
  async csv(emisorId: number, desde?: string, hasta?: string): Promise<string> {
    const [d, h] = rango(desde, hasta);
    const filas: FilaCsv[] = await this.ds.query(
      `SELECT fecha_emision, tipo, consecutivo, clave, referencia, estado, receptor->>'identificacion' AS cliente_id,
              receptor->>'nombre' AS cliente, moneda, tipo_cambio, total_impuesto, total_comprobante, mensaje_hacienda
         FROM nervus_documentos WHERE emisor_id = $1 AND ${DENTRO} ORDER BY fecha_emision`,
      [emisorId, d, h],
    );
    const encabezado = [
      'Fecha',
      'Tipo',
      'Consecutivo',
      'Clave',
      'Referencia',
      'Estado',
      'Identificación cliente',
      'Cliente',
      'Moneda',
      'Tipo de cambio',
      'Impuesto',
      'Total',
      'Mensaje de Hacienda',
    ];
    const lineas = filas.map((f) =>
      [
        fechaCR(new Date(f.fecha_emision)),
        nombreDocumento(f.tipo),
        f.consecutivo,
        f.clave,
        f.referencia,
        f.estado,
        f.cliente_id,
        f.cliente,
        f.moneda,
        Number(f.tipo_cambio),
        Number(f.total_impuesto),
        Number(f.total_comprobante),
        f.mensaje_hacienda,
      ]
        .map(celda)
        .join(','),
    );
    return '\uFEFF' + [encabezado.join(','), ...lineas].join('\r\n');
  }

  /**
   * Lo que hay que revisar: documentos en error, rechazados en las últimas 72 h, atrasados sin respuesta,
   * y certificados que vencen en 30 días o menos. Con emisorId, solo de ese negocio.
   */
  async alertas(emisorId?: number) {
    const filtro = emisorId != null ? 'AND d.emisor_id = $1' : '';
    const params = emisorId != null ? [emisorId] : [];
    const documentos: Record<string, unknown>[] = await this.ds.query(
      `SELECT d.id, d.emisor_id AS "emisorId", e.razon_social AS negocio, d.tipo, d.consecutivo, d.referencia, d.estado,
              d.ultimo_error AS "ultimoError", d.mensaje_hacienda AS "mensajeHacienda", d.created_at AS "createdAt"
         FROM nervus_documentos d JOIN nervus_emisores e ON e.id = d.emisor_id
        WHERE (d.estado = 'error'
               OR (d.estado = 'rechazado' AND d.resuelto_at > now() - interval '72 hours')
               OR (d.estado IN ('pendiente', 'enviado') AND d.created_at < now() - interval '${HORAS_ATRASO} hours')) ${filtro}
        ORDER BY d.created_at DESC LIMIT 200`,
      params,
    );
    const certificados: Record<string, unknown>[] = await this.ds.query(
      `SELECT id, razon_social AS negocio, certificado_vence AS vence FROM nervus_emisores
        WHERE activo AND certificado_vence < now() + interval '30 days' ${emisorId != null ? 'AND id = $1' : ''} ORDER BY certificado_vence`,
      params,
    );
    return { documentos, certificados };
  }
}
