import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/** Llave con que el sistema de un proveedor envía comprobantes de un emisor. Solo se guarda su huella (SHA-256). */
@Entity('nervus_api_keys')
export class ApiKey {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'emisor_id', type: 'integer' }) emisorId: number;
  /** Para quién es: el nombre del proveedor o del sistema */
  @Column({ type: 'varchar', length: 80 }) nombre: string;
  /** Primeros caracteres de la llave, para reconocerla en pantalla */
  @Column({ type: 'varchar', length: 16 }) prefijo: string;
  @Column({ type: 'varchar', length: 64 }) huella: string;
  @Column({ name: 'webhook_url', type: 'varchar', length: 300, nullable: true })
  webhookUrl: string | null;
  @Column({ name: 'webhook_secreto_enc', type: 'text', nullable: true })
  webhookSecretoEnc: string | null;
  @Column({ type: 'boolean', default: true }) activa: boolean;
  @Column({ name: 'ultimo_uso', type: 'timestamptz', nullable: true })
  ultimoUso: Date | null;
  @Column({ name: 'revocada_at', type: 'timestamptz', nullable: true })
  revocadaAt: Date | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
