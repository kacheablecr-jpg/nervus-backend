import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import PDFDocument from 'pdfkit';
import { Documento } from '../entities/documento.entity';
import { Emisor } from '../entities/emisor.entity';
import { calcular } from './calculo';
import { CrearDocumentoDto } from './documentos.dto';

const NOMBRES: Record<string, string> = {
  FE: 'Factura electrónica',
  TE: 'Tiquete electrónico',
  NC: 'Nota de crédito electrónica',
  ND: 'Nota de débito electrónica',
};
const MEDIOS: Record<string, string> = {
  '01': 'Efectivo',
  '02': 'Tarjeta',
  '03': 'Cheque',
  '04': 'Transferencia',
  '05': 'Recaudado por terceros',
  '06': 'SINPE Móvil',
  '07': 'Plataforma digital',
  '99': 'Otro',
};
const ESTADOS: Record<string, string> = {
  pendiente: 'Pendiente de envío',
  enviado: 'Enviado, esperando respuesta',
  aceptado: 'Aceptado por Hacienda',
  rechazado: 'Rechazado por Hacienda',
  error: 'Con error de envío',
};

export const nombreDocumento = (tipo: string) => NOMBRES[tipo] ?? tipo;

/** Fecha y hora de Costa Rica, p. ej. 22/12/2026 18:40. */
export function fechaCR(fecha: Date): string {
  return new Intl.DateTimeFormat('es-CR', {
    timeZone: 'America/Costa_Rica',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(fecha);
}

/** Paleta de Nervus: negro, gris, blanco y rojo. */
const NEGRO = '#111111';
const GRIS = '#6B6B6B';
const GRIS_CLARO = '#F2F2F2';
const ROJO = '#D3202F';

/** Logos de Nervus (carpeta assets en la raíz del proyecto). Si faltan, el PDF sale sin ellos. */
function cargarImagen(nombre: string): Buffer | null {
  const ruta = join(__dirname, '..', '..', 'assets', nombre);
  return existsSync(ruta) ? readFileSync(ruta) : null;
}
const LOGO = cargarImagen('logo-nervus.png');
const ZORRO = cargarImagen('zorro-nervus.png');

/** Representación impresa del comprobante (PDF tamaño carta). */
@Injectable()
export class PdfService {
  generar(doc: Documento, emisor: Emisor): Promise<Buffer> {
    const entrada = doc.entrada as unknown as CrearDocumentoDto;
    const { detalles, totales } = calcular({
      lineas: entrada.lineas,
      cargoServicio: entrada.cargoServicio,
      propina: entrada.propina,
      mediosPago: entrada.mediosPago,
    });
    const moneda = doc.moneda;
    const dinero = (n: number) =>
      `${moneda === 'CRC' ? '¢' : moneda === 'USD' ? '$' : '€'}${n.toLocaleString('es-CR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    return new Promise((resolve, reject) => {
      const pdf = new PDFDocument({
        size: 'LETTER',
        margin: 40,
        info: {
          Title: `${nombreDocumento(doc.tipo)} ${doc.consecutivo}`,
          Producer: 'Nervus',
        },
      });
      const partes: Buffer[] = [];
      pdf.on('data', (c: Buffer) => partes.push(c));
      pdf.on('end', () => resolve(Buffer.concat(partes)));
      pdf.on('error', reject);

      const izq = 40;
      const ancho = pdf.page.width - 80;
      const der = izq + ancho;

      // Encabezado: negocio a la izquierda, logo de Nervus a la derecha, franja roja abajo
      if (LOGO) pdf.image(LOGO, der - 120, 34, { width: 120 });
      pdf
        .fillColor(NEGRO)
        .font('Helvetica-Bold')
        .fontSize(15)
        .text(emisor.nombreComercial || emisor.razonSocial, izq, 40, {
          width: ancho - 140,
        });
      pdf.font('Helvetica').fontSize(8.5).fillColor(GRIS);
      if (emisor.nombreComercial) pdf.text(emisor.razonSocial);
      pdf.text(
        `Cédula ${emisor.cedula}${emisor.telefono ? ` · Tel. ${emisor.telefono}` : ''} · ${emisor.correo}`,
      );
      pdf.text(emisor.otrasSenas, { width: ancho - 140 });
      const yFranja = Math.max(pdf.y + 8, 82);
      pdf.rect(izq, yFranja, ancho, 3).fill(ROJO);
      pdf.y = yFranja + 14;

      // Datos del comprobante
      pdf
        .fillColor(NEGRO)
        .font('Helvetica-Bold')
        .fontSize(13)
        .text(nombreDocumento(doc.tipo).toUpperCase(), izq);
      pdf.font('Helvetica').fontSize(8.5).fillColor(NEGRO);
      const dato = (etiqueta: string, valor: string) =>
        pdf
          .font('Helvetica-Bold')
          .fillColor(GRIS)
          .text(`${etiqueta}: `, { continued: true })
          .font('Helvetica')
          .fillColor(NEGRO)
          .text(valor);
      dato('Consecutivo', doc.consecutivo);
      dato('Clave', doc.clave);
      dato('Fecha', fechaCR(doc.fechaEmision));
      dato(
        'Condición',
        entrada.condicionVenta === '02'
          ? `Crédito a ${entrada.plazoCredito} días`
          : 'Contado',
      );
      dato(
        'Pago',
        entrada.mediosPago
          .map((m) => (m.codigo === '99' ? m.otro : MEDIOS[m.codigo]))
          .join(', '),
      );
      if (moneda !== 'CRC')
        dato(
          'Moneda',
          `${moneda} · Tipo de cambio ${Number(doc.tipoCambio).toFixed(2)}`,
        );
      if (entrada.docReferencia)
        dato(
          'Referencia',
          `${entrada.docReferencia.clave} · ${entrada.docReferencia.razon}`,
        );
      if (doc.receptor) {
        pdf.moveDown(0.6);
        const yCliente = pdf.y;
        pdf.rect(izq, yCliente, 3, 30).fill(ROJO);
        pdf
          .fillColor(NEGRO)
          .font('Helvetica-Bold')
          .fontSize(9)
          .text('CLIENTE', izq + 10, yCliente + 2);
        pdf
          .font('Helvetica')
          .fontSize(8.5)
          .text(
            `${doc.receptor.nombre} · Identificación ${doc.receptor.identificacion}${doc.receptor.correo ? ` · ${doc.receptor.correo}` : ''}`,
            izq + 10,
          );
        pdf.y = Math.max(pdf.y, yCliente + 32);
      }
      pdf.x = izq;
      pdf.moveDown();

      // Detalle
      const columnas = [
        { titulo: 'Cant.', ancho: 50, alinear: 'right' as const },
        {
          titulo: 'Descripción',
          ancho: ancho - 50 - 80 - 45 - 90,
          alinear: 'left' as const,
        },
        { titulo: 'Precio', ancho: 80, alinear: 'right' as const },
        { titulo: 'IVA', ancho: 45, alinear: 'right' as const },
        { titulo: 'Total', ancho: 90, alinear: 'right' as const },
      ];
      const fila = (valores: string[], estilo: 'titulo' | 'par' | 'impar') => {
        pdf
          .font(estilo === 'titulo' ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(8.5);
        const alto = Math.max(
          ...valores.map((v, i) =>
            pdf.heightOfString(v, { width: columnas[i].ancho - 8 }),
          ),
        );
        if (pdf.y + alto + 8 > pdf.page.height - 120) pdf.addPage();
        const yFila = pdf.y;
        if (estilo !== 'impar')
          pdf
            .rect(izq, yFila, ancho, alto + 8)
            .fill(estilo === 'titulo' ? NEGRO : GRIS_CLARO);
        pdf.fillColor(estilo === 'titulo' ? '#FFFFFF' : NEGRO);
        let x = izq;
        valores.forEach((v, i) => {
          pdf.text(v, x + 4, yFila + 4, {
            width: columnas[i].ancho - 8,
            align: columnas[i].alinear,
          });
          x += columnas[i].ancho;
        });
        pdf.x = izq;
        pdf.y = yFila + alto + 8;
      };
      fila(
        columnas.map((c) => c.titulo),
        'titulo',
      );
      detalles.forEach((l, i) => {
        const regalo = l.codigoDescuento ? ' (promoción)' : '';
        fila(
          [
            String(l.cantidad),
            `${l.descripcion}${regalo}`,
            dinero(l.precioUnitario),
            l.impuesto ? `${l.impuesto.tarifa}%` : 'N/S',
            dinero(l.montoTotal),
          ],
          i % 2 ? 'par' : 'impar',
        );
      });
      pdf.moveTo(izq, pdf.y).lineTo(der, pdf.y).strokeColor(GRIS).stroke();
      pdf.moveDown();

      // Totales
      const total = (etiqueta: string, valor: number) => {
        pdf.font('Helvetica').fontSize(9).fillColor(GRIS);
        const y = pdf.y;
        pdf.text(etiqueta, izq, y, { width: ancho - 120, align: 'right' });
        pdf.fillColor(NEGRO).text(dinero(valor), der - 110, y, {
          width: 110,
          align: 'right',
        });
      };
      total('Venta', totales.totalVenta);
      if (totales.totalDescuentos) total('Descuentos', totales.totalDescuentos);
      total('Venta neta', totales.totalVentaNeta);
      total('Impuesto (IVA)', totales.totalImpuesto);
      for (const cargo of totales.otrosCargos ?? [])
        total(cargo.detalle, cargo.monto);
      pdf.moveDown(0.4);
      const yTotal = pdf.y;
      pdf.rect(der - 230, yTotal, 230, 24).fill(ROJO);
      pdf
        .fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(11)
        .text('TOTAL', der - 222, yTotal + 7, { width: 100 })
        .text(dinero(totales.totalComprobante), der - 120, yTotal + 7, {
          width: 112,
          align: 'right',
        });
      pdf.x = izq;
      pdf.y = yTotal + 40;

      // Pie: estado, notas y marca
      pdf.font('Helvetica').fontSize(8).fillColor(GRIS);
      pdf.text(
        `Estado ante Hacienda: ${ESTADOS[doc.estado] ?? doc.estado}`,
        izq,
      );
      if (entrada.notas) pdf.text(`Notas: ${entrada.notas}`);
      const yPie = pdf.page.height - 60;
      pdf.moveTo(izq, yPie).lineTo(der, yPie).strokeColor(GRIS_CLARO).stroke();
      if (ZORRO) pdf.image(ZORRO, izq, yPie + 8, { height: 20 });
      pdf
        .fontSize(7.5)
        .fillColor(GRIS)
        .text(
          'Comprobante electrónico versión 4.4 · Emitido con Nervus',
          izq + (ZORRO ? 26 : 0),
          yPie + 14,
          { lineBreak: false },
        );
      pdf.end();
    });
  }
}
