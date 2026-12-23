import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Not, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { datosDeError, mensajeDe } from '../common/errores-db';
import { NERVUS_ENV } from '../config/env';
import type { NervusEnv } from '../config/env';
import { Emisor } from '../entities/emisor.entity';
import {
  Documento,
  OrigenDocumento,
  ReceptorDoc,
  TipoDocumento,
} from '../entities/documento.entity';
import { EmisoresService } from '../emisores/emisores.service';
import { SignerService } from '../hacienda/signer.service';
import {
  BuildXmlOpts,
  EmisorReceptor,
  XmlBuilderService,
} from '../hacienda/xml-builder.service';
import { generarClave, generarConsecutivo } from '../hacienda/clave';
import { DocType } from '../hacienda/tipos';
import { CrearDocumentoDto } from './documentos.dto';
import { Calculo, ErrorCalculo, calcular, round2 } from './calculo';
import { ReceptoresService } from './receptores.service';
import { ColaEnvio } from './cola-envio';

export const DOC_TYPE: Record<TipoDocumento, DocType> = {
  FE: DocType.FE,
  TE: DocType.TE,
  NC: DocType.NCE,
  ND: DocType.NDE,
};
const CAMPO_CONSECUTIVO: Record<
  TipoDocumento,
  'ultimoFe' | 'ultimoTe' | 'ultimoNc' | 'ultimoNd'
> = {
  FE: 'ultimoFe',
  TE: 'ultimoTe',
  NC: 'ultimoNc',
  ND: 'ultimoNd',
};
/** Diferencia máxima aceptada entre el total del sistema de venta y el que calcula Nervus */
const TOLERANCIA_TOTAL = 0.05;

export interface Quien {
  origen: OrigenDocumento;
  apiKeyId?: number;
  usuarioId?: number;
}

/** JSON con las llaves ordenadas: dos envíos con los mismos datos dan la misma huella. */
function jsonOrdenado(valor: unknown): string {
  if (Array.isArray(valor)) return `[${valor.map(jsonOrdenado).join(',')}]`;
  if (valor && typeof valor === 'object') {
    return `{${Object.keys(valor)
      .filter((k) => (valor as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${jsonOrdenado((valor as Record<string, unknown>)[k])}`,
      )
      .join(',')}}`;
  }
  return JSON.stringify(valor);
}
export const huellaDeEntrada = (dto: CrearDocumentoDto) =>
  createHash('sha256').update(jsonOrdenado(dto)).digest('hex');

@Injectable()
export class DocumentosService {
  private readonly logger = new Logger(DocumentosService.name);

  constructor(
    @InjectRepository(Documento) private readonly docs: Repository<Documento>,
    private readonly ds: DataSource,
    private readonly emisores: EmisoresService,
    private readonly receptores: ReceptoresService,
    private readonly signer: SignerService,
    private readonly xml: XmlBuilderService,
    private readonly cola: ColaEnvio,
    @Inject(NERVUS_ENV) private readonly env: NervusEnv,
  ) {}

  /**
   * Emite un comprobante. Si la referencia ya se emitió con los mismos datos devuelve ese mismo documento
   * (un reintento del proveedor no duplica); con otros datos lo rechaza. Responde de inmediato: el envío a
   * Hacienda lo hace la cola, y el estado llega por consulta o por aviso (webhook).
   */
  async emitir(
    emisorId: number,
    dto: CrearDocumentoDto,
    quien: Quien,
  ): Promise<{
    documento: ReturnType<DocumentosService['publico']>;
    repetido: boolean;
  }> {
    const emisor = await this.emisores.buscar(emisorId);
    if (!emisor.activo)
      throw new BadRequestException('El negocio está desactivado en Nervus.');
    const huella = huellaDeEntrada(dto);
    const existente = await this.porReferencia(
      emisorId,
      dto.tipo,
      dto.referencia,
    );
    if (existente) return this.repetido(existente, huella);

    this.validarEstructura(dto);
    const referencia = await this.documentoDeReferencia(emisorId, dto);
    const calculo = this.calcular(dto);
    const credenciales = this.emisores.credenciales(emisor);
    // Un PIN o certificado equivocado se detecta antes de tomar un consecutivo
    this.signer.verificarCertificado(
      credenciales.certificadoB64,
      credenciales.pin,
    );

    let documento: Documento;
    try {
      documento = await this.ds.transaction(async (manager) => {
        const bloqueado = await manager.findOne(Emisor, {
          where: { id: emisorId },
          lock: { mode: 'pessimistic_write' },
        });
        const campo = CAMPO_CONSECUTIVO[dto.tipo];
        const numero = bloqueado![campo] + 1;
        const consecutivo = generarConsecutivo(
          emisor.sucursal,
          emisor.terminal,
          DOC_TYPE[dto.tipo],
          numero,
        );
        const fechaEmision = new Date();
        const clave = generarClave(fechaEmision, emisor.cedula, consecutivo);
        const xmlSinFirma = this.xml.build(
          DOC_TYPE[dto.tipo],
          this.opcionesXml(
            emisor,
            dto,
            calculo,
            { clave, consecutivo, fechaEmision },
            referencia,
          ),
        );
        const xmlFirmado = this.signer.sign(
          xmlSinFirma,
          credenciales.certificadoB64,
          credenciales.pin,
        );
        await manager.update(Emisor, emisorId, { [campo]: numero });
        return manager.save(
          Documento,
          manager.create(Documento, {
            emisorId,
            origen: quien.origen,
            referencia: dto.referencia,
            huellaEntrada: huella,
            tipo: dto.tipo,
            clave,
            consecutivo,
            estado: 'pendiente',
            fechaEmision,
            receptor: this.receptorDoc(dto),
            moneda: dto.moneda?.codigo ?? 'CRC',
            tipoCambio: String(dto.moneda?.tipoCambio ?? 1),
            totalImpuesto: String(calculo.totales.totalImpuesto),
            totalComprobante: String(calculo.totales.totalComprobante),
            entrada: JSON.parse(JSON.stringify(dto)) as Record<string, unknown>,
            xmlFirmado,
            docReferenciaId: referencia?.id ?? null,
            proximoIntento: fechaEmision,
            apiKeyId: quien.apiKeyId ?? null,
            usuarioId: quien.usuarioId ?? null,
          }),
        );
      });
    } catch (error) {
      // Dos envíos simultáneos de la misma venta: el segundo choca con el índice único y recibe el primero
      const err = datosDeError(error);
      if (
        err.code === '23505' &&
        String(err.constraint ?? err.detail ?? '').includes('referencia')
      ) {
        const ganador = await this.porReferencia(
          emisorId,
          dto.tipo,
          dto.referencia,
        );
        if (ganador) return this.repetido(ganador, huella);
      }
      throw error;
    }

    if (dto.receptor && dto.tipo !== 'TE') {
      this.receptores
        .recordar(emisorId, dto.receptor)
        .catch((e) =>
          this.logger.warn(`No se guardó el cliente: ${mensajeDe(e)}`),
        );
    }
    this.cola.despertar();
    return { documento: this.publico(documento), repetido: false };
  }

  private repetido(doc: Documento, huella: string) {
    if (doc.huellaEntrada !== huella) {
      throw new ConflictException(
        `La referencia ${doc.referencia} ya se emitió (clave ${doc.clave}) con otros datos. Use otra referencia o una nota de crédito.`,
      );
    }
    return { documento: this.publico(doc), repetido: true };
  }

  private validarEstructura(dto: CrearDocumentoDto) {
    if (dto.tipo !== 'TE' && !dto.receptor)
      throw new BadRequestException(
        `Una ${dto.tipo} necesita los datos del cliente (receptor).`,
      );
    if (dto.tipo === 'TE' && dto.receptor)
      throw new BadRequestException(
        'Un tiquete (TE) no lleva cliente. Si el cliente pide factura, emita una FE.',
      );
    if (dto.condicionVenta === '02' && !dto.plazoCredito)
      throw new BadRequestException(
        'Una venta a crédito necesita el plazo en días.',
      );
    if ((dto.tipo === 'NC' || dto.tipo === 'ND') && !dto.docReferencia)
      throw new BadRequestException(
        `Una ${dto.tipo} necesita el comprobante que corrige (docReferencia).`,
      );
    if ((dto.tipo === 'FE' || dto.tipo === 'TE') && dto.docReferencia)
      throw new BadRequestException(
        'Solo las notas de crédito y débito llevan documento de referencia.',
      );
    if (
      dto.moneda &&
      dto.moneda.codigo === 'CRC' &&
      dto.moneda.tipoCambio !== 1
    )
      throw new BadRequestException('En colones el tipo de cambio es 1.');
  }

  /** NC y ND: el original debe ser de este negocio y estar aceptado; una NC no puede devolver más de lo facturado. */
  private async documentoDeReferencia(
    emisorId: number,
    dto: CrearDocumentoDto,
  ): Promise<Documento | null> {
    if (!dto.docReferencia) return null;
    const original = await this.docs.findOne({
      where: { emisorId, clave: dto.docReferencia.clave },
    });
    if (!original)
      throw new BadRequestException(
        'El comprobante de referencia no es de este negocio o no existe en Nervus.',
      );
    if (original.estado !== 'aceptado')
      throw new BadRequestException(
        'Solo se puede corregir un comprobante aceptado por Hacienda.',
      );
    if (original.tipo === 'NC')
      throw new BadRequestException(
        'Una nota de crédito no se corrige con otra nota: haga referencia a la factura o tiquete.',
      );
    if ((dto.moneda?.codigo ?? 'CRC') !== original.moneda)
      throw new BadRequestException(
        `La nota debe ir en la moneda del comprobante (${original.moneda}).`,
      );
    if (dto.tipo === 'NC') {
      const notas = await this.docs.find({
        where: {
          docReferenciaId: original.id,
          tipo: 'NC',
          estado: Not(In(['rechazado'])),
        },
        select: { totalComprobante: true },
      });
      const yaDevuelto = round2(
        notas.reduce((s, n) => s + Number(n.totalComprobante), 0),
      );
      const nuevo = this.calcular(dto).totales.totalComprobante;
      const disponible = round2(Number(original.totalComprobante) - yaDevuelto);
      if (nuevo > disponible + 0.001) {
        throw new BadRequestException(
          `La nota de crédito (${nuevo.toFixed(2)}) supera lo que queda por acreditar de ese comprobante (${disponible.toFixed(2)}).`,
        );
      }
    }
    return original;
  }

  private calcular(dto: CrearDocumentoDto): Calculo {
    try {
      const calculo = calcular({
        lineas: dto.lineas,
        cargoServicio: dto.cargoServicio,
        propina: dto.propina,
        mediosPago: dto.mediosPago,
      });
      if (
        dto.totalEsperado != null &&
        Math.abs(calculo.totales.totalComprobante - dto.totalEsperado) >
          TOLERANCIA_TOTAL
      ) {
        throw new ErrorCalculo(
          `El total que envió (${dto.totalEsperado.toFixed(2)}) no coincide con el de las líneas (${calculo.totales.totalComprobante.toFixed(2)}). Revise precios, descuentos e impuestos.`,
        );
      }
      return calculo;
    } catch (err) {
      if (err instanceof ErrorCalculo)
        throw new BadRequestException(err.message);
      throw err;
    }
  }

  private opcionesXml(
    emisor: Emisor,
    dto: CrearDocumentoDto,
    calculo: Calculo,
    ids: { clave: string; consecutivo: string; fechaEmision: Date },
    referencia: Documento | null,
  ): BuildXmlOpts {
    const emisorXml: EmisorReceptor = {
      nombre: emisor.razonSocial,
      tipoIdentificacion: emisor.tipoId,
      identificacion: emisor.cedula,
      nombreComercial: emisor.nombreComercial ?? undefined,
      telefono: emisor.telefono ?? undefined,
      correo: emisor.correo,
      provincia: emisor.provincia,
      canton: emisor.canton,
      distrito: emisor.distrito,
      barrio: emisor.barrio ?? undefined,
      otrasSenas: emisor.otrasSenas,
    };
    const receptor =
      dto.receptor && dto.tipo !== 'TE'
        ? {
            nombre: dto.receptor.nombre,
            tipoIdentificacion: dto.receptor.tipoId,
            identificacion: dto.receptor.identificacion,
            correo: dto.receptor.correo,
          }
        : undefined;
    return {
      ...ids,
      ...calculo.totales,
      proveedorSistemas: this.env.proveedorSistemas,
      codigoActividad: emisor.actividad,
      codigoActividadReceptor: receptor ? dto.receptor!.actividad : undefined,
      emisor: emisorXml,
      receptor,
      condicionVenta: dto.condicionVenta ?? '01',
      plazoCredito:
        dto.condicionVenta === '02' ? String(dto.plazoCredito) : undefined,
      detalles: calculo.detalles,
      moneda:
        dto.moneda && dto.moneda.codigo !== 'CRC'
          ? { codigo: dto.moneda.codigo, tipoCambio: dto.moneda.tipoCambio }
          : undefined,
      otros: dto.notas,
      ...(referencia
        ? {
            docRefClave: referencia.clave,
            docRefFecha: referencia.fechaEmision,
            docRefCodigo: dto.docReferencia!.codigo,
            docRefRazon: dto.docReferencia!.razon,
          }
        : {}),
    };
  }

  private receptorDoc(dto: CrearDocumentoDto): ReceptorDoc | null {
    if (!dto.receptor || dto.tipo === 'TE') return null;
    const r = dto.receptor;
    return {
      tipoId: r.tipoId,
      identificacion: r.identificacion,
      nombre: r.nombre,
      correo: r.correo ?? null,
      actividad: r.actividad ?? null,
    };
  }

  // ── Consultas ─────────────────────────────────────────────────────────

  porReferencia(emisorId: number, tipo: TipoDocumento, referencia: string) {
    return this.docs.findOne({ where: { emisorId, tipo, referencia } });
  }

  async obtener(emisorId: number, id: number): Promise<Documento> {
    const doc = await this.docs.findOne({ where: { id, emisorId } });
    if (!doc) throw new NotFoundException('El documento no fue encontrado.');
    return doc;
  }

  async porClave(emisorId: number, clave: string): Promise<Documento> {
    const doc = await this.docs.findOne({ where: { clave, emisorId } });
    if (!doc) throw new NotFoundException('El documento no fue encontrado.');
    return doc;
  }

  async listar(
    emisorId: number,
    filtros: {
      estado?: string;
      tipo?: string;
      desde?: string;
      hasta?: string;
      buscar?: string;
      pagina?: number;
      porPagina?: number;
    },
  ) {
    const porPagina = Math.min(
      Math.max(Number(filtros.porPagina) || 50, 1),
      200,
    );
    const pagina = Math.max(Number(filtros.pagina) || 1, 1);
    const qb = this.docs
      .createQueryBuilder('d')
      .select([
        'd.id',
        'd.referencia',
        'd.tipo',
        'd.clave',
        'd.consecutivo',
        'd.estado',
        'd.fechaEmision',
        'd.receptor',
        'd.moneda',
        'd.totalComprobante',
        'd.totalImpuesto',
        'd.mensajeHacienda',
        'd.intentos',
        'd.ultimoError',
        'd.correoEnviadoAt',
        'd.correoError',
        'd.origen',
        'd.docReferenciaId',
        'd.createdAt',
      ])
      .where('d.emisorId = :emisorId', { emisorId });
    if (filtros.estado)
      qb.andWhere('d.estado = :estado', { estado: filtros.estado });
    if (filtros.tipo) qb.andWhere('d.tipo = :tipo', { tipo: filtros.tipo });
    if (filtros.desde)
      qb.andWhere(
        `d.fechaEmision >= (:desde::date)::timestamp AT TIME ZONE 'America/Costa_Rica'`,
        { desde: filtros.desde },
      );
    if (filtros.hasta)
      qb.andWhere(
        `d.fechaEmision < ((:hasta::date + 1)::timestamp AT TIME ZONE 'America/Costa_Rica')`,
        { hasta: filtros.hasta },
      );
    if (filtros.buscar) {
      qb.andWhere(
        `(d.referencia ILIKE :b OR d.consecutivo LIKE :b OR d.clave LIKE :b OR d.receptor->>'nombre' ILIKE :b OR d.receptor->>'identificacion' LIKE :b)`,
        { b: `%${filtros.buscar.replace(/[%_]/g, '')}%` },
      );
    }
    const [filas, total] = await qb
      .orderBy('d.createdAt', 'DESC')
      .skip((pagina - 1) * porPagina)
      .take(porPagina)
      .getManyAndCount();
    return {
      data: filas.map((d) => this.publico(d)),
      total,
      pagina,
      porPagina,
    };
  }

  /** Vuelve a poner en cola un documento que quedó en error (por ejemplo, tras corregir la clave de ATV). */
  async reintentar(emisorId: number, id: number) {
    const doc = await this.obtener(emisorId, id);
    if (doc.estado !== 'error')
      throw new BadRequestException('Solo se reintenta un documento en error.');
    await this.docs.update(id, {
      estado: 'pendiente',
      intentos: 0,
      proximoIntento: new Date(),
      ultimoError: null,
    });
    this.cola.despertar();
    return this.publico(await this.obtener(emisorId, id));
  }

  /** Lo que se muestra de un documento (sin el XML, que se descarga aparte). */
  publico(d: Documento) {
    return {
      id: d.id,
      referencia: d.referencia,
      tipo: d.tipo,
      clave: d.clave,
      consecutivo: d.consecutivo,
      estado: d.estado,
      fechaEmision: d.fechaEmision,
      receptor: d.receptor,
      moneda: d.moneda,
      totalComprobante: Number(d.totalComprobante),
      totalImpuesto: Number(d.totalImpuesto),
      mensajeHacienda: d.mensajeHacienda ?? null,
      intentos: d.intentos,
      ultimoError: d.ultimoError ?? null,
      correoEnviadoAt: d.correoEnviadoAt ?? null,
      correoError: d.correoError ?? null,
      origen: d.origen,
      docReferenciaId: d.docReferenciaId ?? null,
      createdAt: d.createdAt,
    };
  }
}
