import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { HaciendaEnv } from '../hacienda/tipos';

/** Negocio que emite comprobantes con Nervus. Los secretos se guardan cifrados y nunca salen en una respuesta. */
@Entity('nervus_emisores')
export class Emisor {
  @PrimaryGeneratedColumn() id: number;
  /** Código corto que se le da al proveedor para identificar al negocio */
  @Column({ type: 'varchar', length: 40 }) codigo: string;
  @Column({ name: 'razon_social', type: 'varchar', length: 100 })
  razonSocial: string;
  @Column({
    name: 'nombre_comercial',
    type: 'varchar',
    length: 80,
    nullable: true,
  })
  nombreComercial: string | null;
  @Column({ name: 'tipo_id', type: 'varchar', length: 2 }) tipoId:
    | '01'
    | '02'
    | '03'
    | '04';
  @Column({ type: 'varchar', length: 12 }) cedula: string;
  @Column({ type: 'varchar', length: 6 }) actividad: string;
  @Column({ type: 'varchar', length: 160 }) correo: string;
  @Column({ type: 'varchar', length: 20, nullable: true }) telefono:
    | string
    | null;
  @Column({ type: 'varchar', length: 1 }) provincia: string;
  @Column({ type: 'varchar', length: 2 }) canton: string;
  @Column({ type: 'varchar', length: 2 }) distrito: string;
  @Column({ type: 'varchar', length: 5, nullable: true }) barrio: string | null;
  @Column({ name: 'otras_senas', type: 'varchar', length: 250 })
  otrasSenas: string;
  @Column({ type: 'varchar', length: 3, default: '001' }) sucursal: string;
  @Column({ type: 'varchar', length: 5, default: '00001' }) terminal: string;
  @Column({ type: 'varchar', length: 12, default: HaciendaEnv.STAGING })
  ambiente: HaciendaEnv;

  @Column({ name: 'atv_usuario_enc', type: 'text', nullable: true })
  atvUsuarioEnc: string | null;
  @Column({ name: 'atv_clave_enc', type: 'text', nullable: true }) atvClaveEnc:
    | string
    | null;
  @Column({ name: 'certificado_enc', type: 'text', nullable: true })
  certificadoEnc: string | null;
  @Column({ name: 'pin_enc', type: 'text', nullable: true }) pinEnc:
    | string
    | null;
  @Column({ name: 'certificado_vence', type: 'timestamptz', nullable: true })
  certificadoVence: Date | null;

  @Column({ name: 'ultimo_fe', type: 'integer', default: 0 }) ultimoFe: number;
  @Column({ name: 'ultimo_te', type: 'integer', default: 0 }) ultimoTe: number;
  @Column({ name: 'ultimo_nc', type: 'integer', default: 0 }) ultimoNc: number;
  @Column({ name: 'ultimo_nd', type: 'integer', default: 0 }) ultimoNd: number;

  @Column({ type: 'boolean', default: true }) activo: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
