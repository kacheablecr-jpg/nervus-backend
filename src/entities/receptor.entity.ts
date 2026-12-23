import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Cliente (receptor) de un emisor. Se guarda solo al emitir una FE y se puede editar en el panel. */
@Entity('nervus_receptores')
export class Receptor {
  @PrimaryGeneratedColumn() id: number;
  @Column({ name: 'emisor_id', type: 'integer' }) emisorId: number;
  @Column({ name: 'tipo_id', type: 'varchar', length: 2 }) tipoId:
    | '01'
    | '02'
    | '03'
    | '04'
    | '05';
  @Column({ type: 'varchar', length: 20 }) identificacion: string;
  @Column({ type: 'varchar', length: 100 }) nombre: string;
  @Column({ type: 'varchar', length: 160, nullable: true }) correo:
    | string
    | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) telefono:
    | string
    | null;
  @Column({ type: 'varchar', length: 6, nullable: true }) actividad:
    | string
    | null;
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
