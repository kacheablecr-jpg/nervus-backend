import {
  BuildXmlOpts,
  LineaDetalle,
  OtroCargoOpts,
  impuestoNeto,
} from '../hacienda/xml-builder.service';

/** Línea tal como la manda el sistema de venta. */
export interface LineaEntrada {
  cabys: string;
  codigo?: string;
  descripcion: string;
  cantidad: number;
  /** Unidad de medida de Hacienda: Unid, Sp, kg, L, etc. */
  unidad: string;
  precioUnitario: number;
  /** Monto del descuento de la línea (no porcentaje) */
  descuento?: number;
  /** Tarifa del IVA en %: 13, 4, 2, 1 o 0 (exento). Sin impuesto = no sujeto. */
  impuesto?: { tarifa: number } | null;
}

export interface MedioPagoEntrada {
  /** Código de Hacienda: 01 efectivo, 02 tarjeta, 03 cheque, 04 transferencia, 05 terceros, 06 SINPE Móvil, 07 plataforma digital, 99 otro */
  codigo: string;
  monto?: number;
  otro?: string;
}

export interface CalculoEntrada {
  lineas: LineaEntrada[];
  cargoServicio?: number;
  propina?: number;
  mediosPago: MedioPagoEntrada[];
}

export type Totales = Pick<
  BuildXmlOpts,
  | 'totalServGravados'
  | 'totalMercGravadas'
  | 'totalServExentos'
  | 'totalMercExentas'
  | 'totalServNoSujeto'
  | 'totalMercNoSujeta'
  | 'totalGravado'
  | 'totalExento'
  | 'totalNoSujeto'
  | 'totalDescuentos'
  | 'totalImpuesto'
  | 'totalVenta'
  | 'totalVentaNeta'
  | 'otrosCargos'
  | 'totalComprobante'
  | 'medioPago'
>;

export interface Calculo {
  detalles: LineaDetalle[];
  totales: Totales;
}

export const round2 = (n: number) =>
  Math.round((n + Number.EPSILON) * 100) / 100;

/** El CABYS dice si es bien o servicio: los que empiezan con 0 a 4 son bienes (Hacienda rechaza con -110/-111 si se mezclan). */
export const esMercancia = (cabys: string) => /^[0-4]/.test(cabys);

const TARIFAS_VALIDAS = [0, 1, 2, 4, 8, 13];

export class ErrorCalculo extends Error {}

/**
 * Arma las líneas y todos los totales del comprobante a partir de las líneas de la venta, con las mismas reglas
 * del motor de POS ONE+ que Hacienda ya acepta: el descuento va dentro del precio neto de la línea, el impuesto se
 * calcula sobre el neto, y cada monto va en su renglón según sea bien o servicio y gravado, exento o no sujeto.
 * Un artículo regalado (neto 0) va con su precio y un descuento promocional del 100 % (Hacienda no acepta precio 0).
 */
export function calcular(entrada: CalculoEntrada): Calculo {
  if (!entrada.lineas.length)
    throw new ErrorCalculo('El documento no tiene líneas.');
  const detalles = entrada.lineas.map((l, i) => lineaDetalle(l, i + 1));

  const gravada = (l: LineaDetalle) => !!l.impuesto && l.impuesto.tarifa > 0;
  const exenta = (l: LineaDetalle) => !!l.impuesto && l.impuesto.tarifa === 0;
  const noSujeta = (l: LineaDetalle) => !l.impuesto;
  // Los regalos suman su valor en su renglón (gravado, exento…) y salen como descuento: TotalVenta cuadra con los renglones
  const sumar = (filtro: (l: LineaDetalle) => boolean) =>
    round2(detalles.filter(filtro).reduce((s, l) => s + l.subtotal, 0));
  const porTipo = (filtro: (l: LineaDetalle) => boolean) => ({
    merc: sumar((l) => filtro(l) && esMercancia(l.cabysCode!)),
    serv: sumar((l) => filtro(l) && !esMercancia(l.cabysCode!)),
  });

  const gravado = porTipo(gravada);
  const exento = porTipo(exenta);
  const noSujeto = porTipo(noSujeta);
  const regalos = round2(
    detalles.reduce(
      (s, l) => s + (l.codigoDescuento ? (l.descuento ?? 0) : 0),
      0,
    ),
  );
  const totalVenta = sumar(() => true);
  const ventaNeta = round2(totalVenta - regalos);
  const totalImpuesto = round2(
    detalles.reduce((s, l) => s + impuestoNeto(l), 0),
  );

  const otrosCargos: OtroCargoOpts[] = [];
  const servicio = round2(entrada.cargoServicio ?? 0);
  const propina = round2(entrada.propina ?? 0);
  if (servicio < 0 || propina < 0)
    throw new ErrorCalculo(
      'El cargo de servicio y la propina no pueden ser negativos.',
    );
  if (servicio > 0)
    otrosCargos.push({
      tipo: '06',
      detalle: 'Impuesto de servicio',
      monto: servicio,
    });
  if (propina > 0)
    otrosCargos.push({
      tipo: '99',
      tipoOtros: 'Propina voluntaria',
      detalle: 'Propina',
      monto: propina,
    });

  const totalComprobante = round2(
    ventaNeta + totalImpuesto + servicio + propina,
  );
  const pos = (n: number) => (n > 0 ? n : undefined);

  return {
    detalles,
    totales: {
      totalMercGravadas: pos(gravado.merc),
      totalServGravados: pos(gravado.serv),
      totalMercExentas: pos(exento.merc),
      totalServExentos: pos(exento.serv),
      totalMercNoSujeta: pos(noSujeto.merc),
      totalServNoSujeto: pos(noSujeto.serv),
      totalGravado: round2(gravado.merc + gravado.serv),
      totalExento: pos(round2(exento.merc + exento.serv)),
      totalNoSujeto: pos(round2(noSujeto.merc + noSujeto.serv)),
      totalVenta,
      totalDescuentos: pos(regalos),
      totalVentaNeta: ventaNeta,
      totalImpuesto,
      otrosCargos: otrosCargos.length ? otrosCargos : undefined,
      totalComprobante,
      medioPago: mediosDePago(entrada.mediosPago, totalComprobante),
    },
  };
}

function lineaDetalle(l: LineaEntrada, numero: number): LineaDetalle {
  const donde = `Línea ${numero}`;
  if (!/^\d{13}$/.test(l.cabys))
    throw new ErrorCalculo(`${donde}: el CABYS debe tener 13 dígitos.`);
  if (!(l.cantidad > 0))
    throw new ErrorCalculo(`${donde}: la cantidad debe ser mayor que cero.`);
  if (!(l.precioUnitario > 0))
    throw new ErrorCalculo(`${donde}: el precio debe ser mayor que cero.`);
  const tarifa = l.impuesto ? Number(l.impuesto.tarifa) : null;
  if (tarifa != null && !TARIFAS_VALIDAS.includes(tarifa))
    throw new ErrorCalculo(
      `${donde}: la tarifa ${tarifa} % no existe. Use 13, 8, 4, 2, 1 o 0.`,
    );

  const bruto = round2(l.cantidad * l.precioUnitario);
  const descuento = round2(l.descuento ?? 0);
  if (descuento < 0 || descuento > bruto)
    throw new ErrorCalculo(
      `${donde}: el descuento debe estar entre 0 y el monto de la línea.`,
    );
  const base = {
    numeroLinea: numero,
    cabysCode: l.cabys,
    codigo: l.codigo || undefined,
    descripcion: l.descripcion.slice(0, 200),
    cantidad: l.cantidad,
    unidadMedida: l.unidad,
  };

  const netoLinea = round2(bruto - descuento);
  if (netoLinea <= 0) {
    return {
      ...base,
      precioUnitario: l.precioUnitario,
      subtotal: bruto,
      descuento: bruto,
      codigoDescuento: '06',
      impuesto: tarifa != null ? { codigo: '01', tarifa, monto: 0 } : undefined,
      montoTotal: 0,
    };
  }
  const monto = tarifa != null ? round2((netoLinea * tarifa) / 100) : 0;
  return {
    ...base,
    precioUnitario: netoLinea / l.cantidad,
    subtotal: netoLinea,
    impuesto: tarifa != null ? { codigo: '01', tarifa, monto } : undefined,
    montoTotal: round2(netoLinea + monto),
  };
}

function mediosDePago(
  medios: MedioPagoEntrada[],
  total: number,
): BuildXmlOpts['medioPago'] {
  if (!medios.length)
    throw new ErrorCalculo('Indique al menos un medio de pago.');
  if (medios.length > 4)
    throw new ErrorCalculo('Hacienda acepta como máximo 4 medios de pago.');
  for (const m of medios) {
    if (!/^(0[1-7]|99)$/.test(m.codigo))
      throw new ErrorCalculo(`El medio de pago ${m.codigo} no existe.`);
    if (m.codigo === '99' && !m.otro)
      throw new ErrorCalculo(
        'El medio de pago 99 (otro) necesita su descripción.',
      );
  }
  if (medios.length === 1)
    return [{ code: medios[0].codigo, otro: medios[0].otro }];
  if (medios.some((m) => m.monto == null || m.monto <= 0))
    throw new ErrorCalculo(
      'Con varios medios de pago, cada uno necesita su monto.',
    );
  const suma = round2(medios.reduce((s, m) => s + m.monto!, 0));
  if (Math.abs(suma - total) > 0.01)
    throw new ErrorCalculo(
      `Los medios de pago suman ${suma.toFixed(2)} y el comprobante ${total.toFixed(2)}.`,
    );
  return medios.map((m) => ({
    code: m.codigo,
    otro: m.otro,
    total: round2(m.monto!),
  }));
}
