import { NotFoundException, StreamableFile } from '@nestjs/common';
import { Documento } from '../entities/documento.entity';
import { leerRespuesta } from './respuesta-hacienda';

/** XML firmado del comprobante, para descargar. */
export function archivoXml(doc: Documento): StreamableFile {
  return new StreamableFile(Buffer.from(doc.xmlFirmado, 'utf8'), {
    type: 'application/xml; charset=utf-8',
    disposition: `attachment; filename="${doc.clave}.xml"`,
  });
}

/** Respuesta de Hacienda (MensajeHacienda) ya decodificada. */
export function archivoRespuesta(doc: Documento): StreamableFile {
  const { xml } = leerRespuesta(doc.respuestaXml);
  if (!xml)
    throw new NotFoundException(
      'Hacienda todavía no ha respondido este documento.',
    );
  return new StreamableFile(Buffer.from(xml, 'utf8'), {
    type: 'application/xml; charset=utf-8',
    disposition: `attachment; filename="${doc.clave}-respuesta.xml"`,
  });
}

export function archivoPdf(doc: Documento, pdf: Buffer): StreamableFile {
  return new StreamableFile(pdf, {
    type: 'application/pdf',
    disposition: `inline; filename="${doc.clave}.pdf"`,
  });
}
