import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** admin: System ONE (ve y administra todo). negocio: solo ve los comprobantes de su emisor. */
export type Rol = 'admin' | 'negocio';

@Entity('nervus_users')
export class Usuario {
  @PrimaryGeneratedColumn() id: number;
  @Column({ type: 'varchar', length: 100 }) username: string;
  @Column({ name: 'nombre', type: 'varchar', length: 100, nullable: true })
  nombre: string | null;
  @Column({
    name: 'password_hash',
    type: 'varchar',
    length: 255,
    select: false,
  })
  passwordHash: string;
  @Column({ type: 'varchar', length: 20 }) role: Rol;
  @Column({ name: 'emisor_id', type: 'integer', nullable: true }) emisorId:
    | number
    | null;
  @Column({ type: 'boolean', default: true }) active: boolean;
  @CreateDateColumn({ name: 'created_at', type: 'timestamp' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' }) updatedAt: Date;
}
