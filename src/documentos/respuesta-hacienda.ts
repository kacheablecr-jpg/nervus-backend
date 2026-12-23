/** Lee la respuesta de Hacienda (MensajeHacienda, en base64): su código y el detalle del motivo. */
export function leerRespuesta(respuestaB64: string | null | undefined): {
  mensaje: '1' | '2' | '3' | null;
  detalle: string | null;
  xml: string | null;
} {
  if (!respuestaB64) return { mensaje: null, detalle: null, xml: null };
  let xml: string;
  try {
    xml = Buffer.from(respuestaB64, 'base64').toString('utf8');
  } catch {
    return { mensaje: null, detalle: null, xml: null };
  }
  const tag = (nombre: string) =>
    new RegExp(`<(?:[\\w-]+:)?${nombre}>([\\s\\S]*?)</(?:[\\w-]+:)?${nombre}>`)
      .exec(xml)?.[1]
      ?.trim() ?? null;
  const mensaje = tag('Mensaje');
  const detalle = tag('DetalleMensaje');
  return {
    mensaje:
      mensaje === '1' || mensaje === '2' || mensaje === '3' ? mensaje : null,
    detalle: detalle ? decodificar(detalle).slice(0, 4000) : null,
    xml,
  };
}

function decodificar(texto: string): string {
  return texto
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Espera antes del siguiente intento de envío: crece con cada fallo, hasta una hora. */
export function esperaReintento(intentos: number): number {
  const pasos = [30, 60, 120, 300, 600, 900, 1800, 3600];
  return pasos[Math.min(Math.max(intentos - 1, 0), pasos.length - 1)] * 1000;
}

/** Cada cuánto se consulta un documento ya enviado: seguido al principio, luego más espaciado. */
export function esperaConsulta(enviadoHaceMs: number): number {
  if (enviadoHaceMs < 2 * 60_000) return 15_000;
  if (enviadoHaceMs < 30 * 60_000) return 60_000;
  return 10 * 60_000;
}

/** Intentos de envío antes de dejar el documento en error para revisión. */
export const MAX_INTENTOS = 12;
