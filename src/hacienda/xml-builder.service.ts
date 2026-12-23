import { Injectable } from '@nestjs/common';
import { create } from 'xmlbuilder2';
import { DocType, ExonerationData } from './tipos';

export interface LineaDetalle {
  numeroLinea: number;
  codigo?: string;
  cabysCode?: string;
  descripcion: string;
  cantidad: number;
  unidadMedida: string; // 'Sp' = Servicio, 'Unid' = Unidad
  precioUnitario: number;
  descuento?: number;
  /** CodigoDescuento v4.4 (06 = promocional). Con código se declara el descuento en formato 4.4. */
  codigoDescuento?: string;
  subtotal: number;
  impuesto?: {
    codigo: string; // '01' = IVA
    tarifa: number; // porcentaje: 13, 4, 2, 1
    monto: number;
    /** Exoneración de la línea: el impuesto neto es monto − exoneracion.monto */
    exoneracion?: { datos: ExonerationData; tarifa: number; monto: number };
  };
  montoTotal: number;
}

/** Impuesto que de verdad se cobra en la línea */
export const impuestoNeto = (l: LineaDetalle): number =>
  Math.round(
    ((l.impuesto?.monto ?? 0) - (l.impuesto?.exoneracion?.monto ?? 0)) * 100000,
  ) / 100000;

/** CodigoReferencia (anexos v4.4): 01=anula, 02=corrige texto, 03=corrige monto, 04=referencia a otro documento, 05=sustituye por contingencia, 06=devolución de mercancía */
export type DocRefCodigo = '01' | '02' | '03' | '04' | '05' | '06';

export interface EmisorReceptor {
  nombre: string;
  tipoIdentificacion: '01' | '02' | '03' | '04' | '05'; // 01=física, 02=jurídica, 03=DIMEX, 04=NITE, 05=extranjero no domiciliado
  identificacion: string;
  nombreComercial?: string;
  telefono?: string;
  correo?: string;
  provincia?: string;
  canton?: string;
  distrito?: string;
  barrio?: string;
  otrasSenas?: string;
}

export interface OtroCargoOpts {
  /** Nota 16 v4.4: 06 = impuesto de servicio 10%, 99 = otros cargos (con tipoOtros) */
  tipo: string;
  /** Obligatorio con el tipo 99: describe el cargo (ej. propina voluntaria) */
  tipoOtros?: string;
  detalle: string;
  monto: number;
}

/** InformacionReferencia general (la FEC la exige: referencia al documento de papel del proveedor) */
export interface ReferenciaOpts {
  tipoDoc: string; // TipoDocIR: 01…18 o 99 Otros
  tipoDocOtro?: string; // obligatorio con 99
  numero?: string;
  fecha: Date;
  codigo?: string; // 01, 02, 04, 05, 99
  razon?: string;
}

export interface BuildXmlOpts {
  clave: string;
  /** v4.4: cédula del proveedor del sistema con que se emite (la de Nervus, viene de la configuración) */
  proveedorSistemas: string;
  consecutivo: string;
  fechaEmision: Date;
  /** Actividad del emisor. En la FEC el emisor es el proveedor y es opcional */
  codigoActividad?: string;
  /** Actividad económica del comprador (receptor): obligatoria en la FEC, opcional en la FE */
  codigoActividadReceptor?: string;
  referencia?: ReferenciaOpts;
  totalMercExentas?: number;
  emisor: EmisorReceptor;
  receptor?: EmisorReceptor;
  condicionVenta: '01' | '02' | '03' | '04' | '05' | '06' | '07' | '08' | '09'; // 01=contado, 02=crédito
  plazoCredito?: string;
  medioPago: { code: string; otro?: string; total?: number }[]; // total obligatorio cuando hay más de un medio de pago
  detalles: LineaDetalle[];
  totalServGravados?: number;
  totalMercGravadas?: number;
  totalServExentos?: number;
  totalServExonerado?: number;
  totalMercExonerada?: number;
  totalExonerado?: number;
  totalServNoSujeto?: number;
  totalMercNoSujeta?: number;
  totalGravado: number;
  totalExento?: number;
  totalNoSujeto?: number;
  totalDescuentos?: number;
  totalImpuesto: number;
  totalVenta: number;
  totalVentaNeta: number;
  otrosCargos?: OtroCargoOpts[];
  totalComprobante: number;
  /** Moneda en que están expresados los montos (ISO 4217) y su tipo de cambio a colones. Por defecto CRC / 1 */
  moneda?: { codigo: string; tipoCambio: number };
  otros?: string; // Notas adicionales
  docRefClave?: string; // Para NCE/NDE: clave del documento de referencia
  docRefConsecutivo?: string;
  docRefFecha?: Date;
  docRefCodigo?: DocRefCodigo;
  docRefRazon?: string;
}

const ROOT_TAGS: Record<DocType, string> = {
  [DocType.FE]: 'FacturaElectronica',
  [DocType.TE]: 'TiqueteElectronico',
  [DocType.NCE]: 'NotaCreditoElectronica',
  [DocType.NDE]: 'NotaDebitoElectronica',
  [DocType.FEC]: 'FacturaElectronicaCompra',
};

const NS_MAP: Record<DocType, string> = {
  [DocType.FE]:
    'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/facturaElectronica',
  [DocType.TE]:
    'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/tiqueteElectronico',
  [DocType.NCE]:
    'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/notaCreditoElectronica',
  [DocType.NDE]:
    'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/notaDebitoElectronica',
  [DocType.FEC]:
    'https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/facturaElectronicaCompra',
};

function fmtDate(d: Date): string {
  // Convertir UTC a hora local CR (UTC-6) antes de formatear
  const cr = new Date(d.getTime() - 6 * 60 * 60 * 1000);
  return cr.toISOString().slice(0, 19) + '-06:00';
}

function fmtNum(n: number, decimals = 2): string {
  return n.toFixed(decimals);
}

/** Mapeo porcentaje IVA → CodigoTarifa Hacienda CR v4.3 */
const CODIGO_TARIFA: Record<number, string> = {
  0: '10', // Tarifa exenta
  1: '02', // Reducida 1%
  2: '03', // Reducida 2%
  4: '04', // Reducida 4%
  8: '07', // Transitorio 8%
  13: '08', // General 13%
};
function codigoTarifa(pct: number): string {
  return CODIGO_TARIFA[pct] ?? '08';
}

@Injectable()
export class XmlBuilderService {
  build(docType: DocType, opts: BuildXmlOpts): string {
    const rootTag = ROOT_TAGS[docType];
    const ns = NS_MAP[docType];

    const root = create({ version: '1.0', encoding: 'UTF-8' }).ele(rootTag, {
      xmlns: ns,
      'xmlns:ds': 'http://www.w3.org/2000/09/xmldsig#',
      'xmlns:xsd': 'http://www.w3.org/2001/XMLSchema',
      'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
    });

    root.ele('Clave').txt(opts.clave);
    root
      .ele('ProveedorSistemas')
      .txt(opts.proveedorSistemas.replace(/\D/g, ''));
    const esFec = docType === DocType.FEC;
    if (opts.codigoActividad)
      root.ele('CodigoActividadEmisor').txt(opts.codigoActividad);
    // Obligatoria en la FEC; en la FE va cuando el cliente la pide (ej. la orden de compra de Marriott)
    if (esFec || opts.codigoActividadReceptor)
      root
        .ele('CodigoActividadReceptor')
        .txt(opts.codigoActividadReceptor ?? '');
    root.ele('NumeroConsecutivo').txt(opts.consecutivo);
    root.ele('FechaEmision').txt(fmtDate(opts.fechaEmision));

    // ── Emisor
    const emisorEl = root.ele('Emisor');
    emisorEl.ele('Nombre').txt(opts.emisor.nombre);
    const idEmisor = emisorEl.ele('Identificacion');
    idEmisor.ele('Tipo').txt(opts.emisor.tipoIdentificacion);
    idEmisor.ele('Numero').txt(opts.emisor.identificacion.replace(/\D/g, ''));
    if (opts.emisor.nombreComercial)
      emisorEl.ele('NombreComercial').txt(opts.emisor.nombreComercial);
    const ubEmisor = emisorEl.ele('Ubicacion');
    ubEmisor.ele('Provincia').txt(opts.emisor.provincia ?? '1');
    ubEmisor.ele('Canton').txt(opts.emisor.canton ?? '01');
    ubEmisor.ele('Distrito').txt(opts.emisor.distrito ?? '01');
    ubEmisor.ele('Barrio').txt(opts.emisor.barrio ?? '00001');
    ubEmisor.ele('OtrasSenas').txt(opts.emisor.otrasSenas ?? 'Costa Rica');
    if (opts.emisor.telefono) {
      const tel = emisorEl.ele('Telefono');
      tel.ele('CodigoPais').txt('506');
      tel
        .ele('NumTelefono')
        .txt(opts.emisor.telefono.replace(/\D/g, '').slice(-8));
    }
    if (opts.emisor.correo)
      emisorEl.ele('CorreoElectronico').txt(opts.emisor.correo);

    // ── Receptor (solo FE y NCE)
    if (opts.receptor && docType !== DocType.TE) {
      const recEl = root.ele('Receptor');
      recEl.ele('Nombre').txt(opts.receptor.nombre);
      if (opts.receptor.identificacion) {
        const idRec = recEl.ele('Identificacion');
        idRec.ele('Tipo').txt(opts.receptor.tipoIdentificacion);
        // El extranjero se identifica con su pasaporte (puede llevar letras); las cédulas, solo dígitos
        const numeroReceptor =
          opts.receptor.tipoIdentificacion === '05'
            ? opts.receptor.identificacion.replace(/[^A-Za-z0-9]/g, '')
            : opts.receptor.identificacion.replace(/\D/g, '');
        idRec.ele('Numero').txt(numeroReceptor);
      }
      if (opts.receptor.correo)
        recEl.ele('CorreoElectronico').txt(opts.receptor.correo);
    }

    root.ele('CondicionVenta').txt(opts.condicionVenta);
    if (opts.plazoCredito) root.ele('PlazoCredito').txt(opts.plazoCredito);

    // ── Detalle de servicios
    const detSrv = root.ele('DetalleServicio');
    for (const linea of opts.detalles) {
      const ln = detSrv.ele('LineaDetalle');
      ln.ele('NumeroLinea').txt(String(linea.numeroLinea));
      ln.ele('CodigoCABYS').txt(linea.cabysCode ?? '0000000000000');
      if (linea.codigo) {
        const cc = ln.ele('CodigoComercial');
        cc.ele('Tipo').txt('04');
        cc.ele('Codigo').txt(linea.codigo);
      }
      ln.ele('Cantidad').txt(fmtNum(linea.cantidad, 3));
      ln.ele('UnidadMedida').txt(linea.unidadMedida);
      ln.ele('Detalle').txt(linea.descripcion);
      // 5 decimales: Cantidad × PrecioUnitario debe cuadrar con MontoTotal
      ln.ele('PrecioUnitario').txt(fmtNum(linea.precioUnitario, 5));
      ln.ele('MontoTotal').txt(fmtNum(linea.subtotal));
      if (linea.descuento && linea.descuento > 0) {
        const desc = ln.ele('Descuento');
        desc.ele('MontoDescuento').txt(fmtNum(linea.descuento));
        if (linea.codigoDescuento)
          desc.ele('CodigoDescuento').txt(linea.codigoDescuento);
        desc
          .ele('NaturalezaDescuento')
          .txt(
            linea.codigoDescuento === '06'
              ? 'Promocion'
              : 'Descuento comercial',
          );
      }
      const subtotalNeto = linea.subtotal - (linea.descuento ?? 0);
      ln.ele('SubTotal').txt(fmtNum(subtotalNeto));
      ln.ele('BaseImponible').txt(fmtNum(subtotalNeto));
      if (linea.impuesto) {
        const imp = ln.ele('Impuesto');
        imp.ele('Codigo').txt(linea.impuesto.codigo);
        imp.ele('CodigoTarifaIVA').txt(codigoTarifa(linea.impuesto.tarifa));
        imp.ele('Tarifa').txt(fmtNum(linea.impuesto.tarifa));
        imp.ele('Monto').txt(fmtNum(linea.impuesto.monto));
        const exo = linea.impuesto.exoneracion;
        if (exo) {
          const ex = imp.ele('Exoneracion');
          ex.ele('TipoDocumentoEX1').txt(exo.datos.documentType);
          if (exo.datos.documentTypeOther)
            ex.ele('TipoDocumentoOTRO').txt(exo.datos.documentTypeOther);
          ex.ele('NumeroDocumento').txt(exo.datos.documentNumber);
          if (exo.datos.lawArticle)
            ex.ele('Articulo').txt(String(exo.datos.lawArticle));
          if (exo.datos.lawSubsection)
            ex.ele('Inciso').txt(String(exo.datos.lawSubsection));
          ex.ele('NombreInstitucion').txt(exo.datos.institution);
          if (exo.datos.institutionOther)
            ex.ele('NombreInstitucionOtros').txt(exo.datos.institutionOther);
          ex.ele('FechaEmisionEX').txt(`${exo.datos.issuedAt}-06:00`);
          ex.ele('TarifaExonerada').txt(fmtNum(exo.tarifa));
          ex.ele('MontoExoneracion').txt(fmtNum(exo.monto));
        }
        // La FEC no tiene ImpuestoAsumidoEmisorFabrica en la línea
        if (!esFec) ln.ele('ImpuestoAsumidoEmisorFabrica').txt('0.00');
        ln.ele('ImpuestoNeto').txt(fmtNum(impuestoNeto(linea)));
      } else if (esFec) {
        // En la FEC el impuesto es obligatorio en toda línea: exento = tarifa 10 con monto 0
        const imp = ln.ele('Impuesto');
        imp.ele('Codigo').txt('01');
        imp.ele('CodigoTarifaIVA').txt('10');
        imp.ele('Tarifa').txt('0.00');
        imp.ele('Monto').txt('0.00');
        ln.ele('ImpuestoNeto').txt('0.00');
      }
      ln.ele('MontoTotalLinea').txt(fmtNum(linea.montoTotal));
    }

    // ── Otros cargos (cargo de servicio, cobros estatales, etc.)
    if (opts.otrosCargos?.length) {
      for (const cargo of opts.otrosCargos) {
        const oc = root.ele('OtrosCargos');
        oc.ele('TipoDocumentoOC').txt(cargo.tipo);
        if (cargo.tipoOtros) oc.ele('TipoDocumentoOTROS').txt(cargo.tipoOtros);
        oc.ele('Detalle').txt(cargo.detalle);
        oc.ele('MontoCargo').txt(fmtNum(cargo.monto));
      }
    }

    // ── Resumen
    const resumen = root.ele('ResumenFactura');
    const moneda = resumen.ele('CodigoTipoMoneda');
    moneda.ele('CodigoMoneda').txt(opts.moneda?.codigo ?? 'CRC');
    moneda
      .ele('TipoCambio')
      .txt(opts.moneda ? fmtNum(opts.moneda.tipoCambio, 5) : '1.00');
    // Cada monto gravado va en su renglón según sea servicio o mercancía; darlo
    // todo por servicios hace que Hacienda rechace con los errores -110 y -111.
    if ((opts.totalServGravados ?? 0) > 0)
      resumen.ele('TotalServGravados').txt(fmtNum(opts.totalServGravados!));
    if ((opts.totalServExentos ?? 0) > 0)
      resumen.ele('TotalServExentos').txt(fmtNum(opts.totalServExentos!));
    if ((opts.totalServExonerado ?? 0) > 0)
      resumen.ele('TotalServExonerado').txt(fmtNum(opts.totalServExonerado!));
    if ((opts.totalServNoSujeto ?? 0) > 0)
      resumen.ele('TotalServNoSujeto').txt(fmtNum(opts.totalServNoSujeto!));
    if (opts.totalMercGravadas)
      resumen
        .ele('TotalMercanciasGravadas')
        .txt(fmtNum(opts.totalMercGravadas));
    if ((opts.totalMercExentas ?? 0) > 0)
      resumen.ele('TotalMercanciasExentas').txt(fmtNum(opts.totalMercExentas!));
    if ((opts.totalMercExonerada ?? 0) > 0)
      resumen.ele('TotalMercExonerada').txt(fmtNum(opts.totalMercExonerada!));
    if ((opts.totalMercNoSujeta ?? 0) > 0)
      resumen.ele('TotalMercNoSujeta').txt(fmtNum(opts.totalMercNoSujeta!));
    if (opts.totalGravado > 0)
      resumen.ele('TotalGravado').txt(fmtNum(opts.totalGravado));
    if ((opts.totalExento ?? 0) > 0)
      resumen.ele('TotalExento').txt(fmtNum(opts.totalExento!));
    if ((opts.totalExonerado ?? 0) > 0)
      resumen.ele('TotalExonerado').txt(fmtNum(opts.totalExonerado!));
    if ((opts.totalNoSujeto ?? 0) > 0)
      resumen.ele('TotalNoSujeto').txt(fmtNum(opts.totalNoSujeto!));
    resumen.ele('TotalVenta').txt(fmtNum(opts.totalVenta));
    if (opts.totalDescuentos)
      resumen.ele('TotalDescuentos').txt(fmtNum(opts.totalDescuentos));
    resumen.ele('TotalVentaNeta').txt(fmtNum(opts.totalVentaNeta));
    // TotalDesgloseImpuesto: requerido cuando hay impuestos en las líneas
    const impMap = new Map<
      string,
      { codigo: string; codigoTarifa: string; total: number }
    >();
    // La FEC declara impuesto en toda línea (exento = tarifa 10, monto 0) y Hacienda exige
    // que también aparezca en el desglose
    if (docType === DocType.FEC && opts.detalles.some((l) => !l.impuesto)) {
      impMap.set('01_10', { codigo: '01', codigoTarifa: '10', total: 0 });
    }
    for (const linea of opts.detalles) {
      // Las líneas exentas (tarifa 10, monto 0) también van en el desglose
      if (
        linea.impuesto &&
        (linea.impuesto.monto > 0 || linea.impuesto.tarifa === 0)
      ) {
        const ct = codigoTarifa(linea.impuesto.tarifa ?? 0);
        const key = `${linea.impuesto.codigo ?? '01'}_${ct}`;
        const ex = impMap.get(key);
        if (ex) {
          ex.total += impuestoNeto(linea);
        } else {
          impMap.set(key, {
            codigo: linea.impuesto.codigo ?? '01',
            codigoTarifa: ct,
            total: impuestoNeto(linea),
          });
        }
      }
    }
    for (const imp of impMap.values()) {
      const desg = resumen.ele('TotalDesgloseImpuesto');
      desg.ele('Codigo').txt(imp.codigo);
      desg.ele('CodigoTarifaIVA').txt(imp.codigoTarifa);
      desg.ele('TotalMontoImpuesto').txt(fmtNum(imp.total));
    }
    resumen.ele('TotalImpuesto').txt(fmtNum(opts.totalImpuesto));
    const totalOtrosCargos =
      opts.otrosCargos?.reduce((s, c) => s + c.monto, 0) ?? 0;
    if (totalOtrosCargos > 0)
      resumen.ele('TotalOtrosCargos').txt(fmtNum(totalOtrosCargos));
    for (const mp of opts.medioPago) {
      const mpEl = resumen.ele('MedioPago');
      mpEl.ele('TipoMedioPago').txt(mp.code);
      if (mp.code === '99' && mp.otro) mpEl.ele('MedioPagoOtros').txt(mp.otro);
      if (mp.total != null) mpEl.ele('TotalMedioPago').txt(fmtNum(mp.total));
    }
    resumen.ele('TotalComprobante').txt(fmtNum(opts.totalComprobante));

    // ── Documento de referencia (NCE / NDE)
    if (opts.referencia) {
      const ref = root.ele('InformacionReferencia');
      ref.ele('TipoDocIR').txt(opts.referencia.tipoDoc);
      if (opts.referencia.tipoDocOtro)
        ref.ele('TipoDocRefOTRO').txt(opts.referencia.tipoDocOtro);
      if (opts.referencia.numero)
        ref.ele('Numero').txt(opts.referencia.numero.slice(0, 50));
      ref.ele('FechaEmisionIR').txt(fmtDate(opts.referencia.fecha));
      if (opts.referencia.codigo) ref.ele('Codigo').txt(opts.referencia.codigo);
      if (opts.referencia.razon)
        ref.ele('Razon').txt(opts.referencia.razon.slice(0, 180));
    } else if (opts.docRefClave) {
      const ref = root.ele('InformacionReferencia');
      ref.ele('TipoDocIR').txt(opts.docRefClave.substring(29, 31));
      ref.ele('Numero').txt(opts.docRefClave);
      ref.ele('FechaEmisionIR').txt(fmtDate(opts.docRefFecha ?? new Date()));
      ref.ele('Codigo').txt(opts.docRefCodigo ?? '01');
      ref.ele('Razon').txt(opts.docRefRazon ?? 'Anulación');
    }

    if (opts.otros)
      root.ele('Otros').ele('OtroTexto').txt(opts.otros.slice(0, 500));

    return root.end({ prettyPrint: false });
  }
}
