import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type TipoDocumento = 'FE' | 'TE' | 'NC' | 'ND';
export type EstadoDocumento =
  | 'pendiente'
  | 'enviado'
  | 'aceptado'
  | 'rechazado'
  | 'error';
export type OrigenDocumento = 'api' | 'panel' | 'archivo';

/** Estados en que Hacienda ya respondió y el documento no cambia más. */
export const ESTADOS_FINALES: EstadoDocumento[] = ['aceptado', 'rechazado'];

export interface ReceptorDoc {
  tipoId: '01' | '02' | '03' | '04' | '05';
  identificacion: string;
  nombre: string;
  correo?: string | null;
  actividad?: string | null;
}

/**
 * Comprobante electrónico. Nunca se borra. Se guarda con su XML firmado antes de enviarlo: si el envío falla,
 * se reintenta con la misma clave y el mismo consecutivo (no se pierde el número).
 */
@Entity('nervus_documentos')
export class Documento {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'emisor_id', type: 'integer' }) emisorId: number;
  @Column({ type: 'varchar', length: 10 }) origen: OrigenDocumento;
  /** Número del documento en el sistema que lo manda: con él no se emite dos veces la misma venta */
  @Column({ type: 'varchar', length: 60 }) referencia: string;
  /** Huella de lo recibido: la misma referencia con otros datos se rechaza */
  @Column({ name: 'huella_entrada', type: 'varchar', length: 64 })
  huellaEntrada: string;
  @Column({ type: 'varchar', length: 2 }) tipo: TipoDocumento;
  @Column({ type: 'varchar', length: 50 }) clave: string;
  @Column({ type: 'varchar', length: 20 }) consecutivo: string;
  @Column({ type: 'varchar', length: 12, default: 'pendiente' })
  estado: EstadoDocumento;
  @Column({ name: 'fecha_emision', type: 'timestamptz' }) fechaEmision: Date;
  @Column({ type: 'jsonb', nullable: true }) receptor: ReceptorDoc | null;
  @Column({ type: 'varchar', length: 3, default: 'CRC' }) moneda: string;
  @Column({
    name: 'tipo_cambio',
    type: 'numeric',
    precision: 18,
    scale: 5,
    default: 1,
  })
  tipoCambio: string;
  @Column({ name: 'total_impuesto', type: 'numeric', precision: 18, scale: 5 })
  totalImpuesto: string;
  @Column({
    name: 'total_comprobante',
    type: 'numeric',
    precision: 18,
    scale: 5,
  })
  totalComprobante: string;
  /** Lo que mandó el sistema de venta, tal cual (para el PDF y para revisar) */
  @Column({ type: 'jsonb' }) entrada: Record<string, unknown>;
  @Column({ name: 'xml_firmado', type: 'text' }) xmlFirmado: string;
  @Column({ name: 'respuesta_xml', type: 'text', nullable: true })
  respuestaXml: string | null;
  @Column({ name: 'mensaje_hacienda', type: 'text', nullable: true })
  mensajeHacienda: string | null;
  @Column({ name: 'doc_referencia_id', type: 'integer', nullable: true })
  docReferenciaId: number | null;

  @Column({ type: 'integer', default: 0 }) intentos: number;
  @Column({ name: 'proximo_intento', type: 'timestamptz', nullable: true })
  proximoIntento: Date | null;
  @Column({ name: 'ultimo_error', type: 'text', nullable: true }) ultimoError:
    | string
    | null;
  @Column({ name: 'enviado_at', type: 'timestamptz', nullable: true })
  enviadoAt: Date | null;
  @Column({ name: 'resuelto_at', type: 'timestamptz', nullable: true })
  resueltoAt: Date | null;

  @Column({ name: 'correo_pendiente', type: 'boolean', default: false })
  correoPendiente: boolean;
  @Column({ name: 'correo_enviado_at', type: 'timestamptz', nullable: true })
  correoEnviadoAt: Date | null;
  @Column({ name: 'correo_error', type: 'text', nullable: true }) correoError:
    | string
    | null;
  @Column({ name: 'correo_intentos', type: 'integer', default: 0 })
  correoIntentos: number;
  @Column({ name: 'webhook_pendiente', type: 'boolean', default: false })
  webhookPendiente: boolean;
  @Column({ name: 'webhook_intentos', type: 'integer', default: 0 })
  webhookIntentos: number;

  @Column({ name: 'api_key_id', type: 'integer', nullable: true }) apiKeyId:
    | number
    | null;
  @Column({ name: 'usuario_id', type: 'integer', nullable: true }) usuarioId:
    | number
    | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
