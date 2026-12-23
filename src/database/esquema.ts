import { Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import type { NervusEnv } from '../config/env';

const TABLAS = [
  `CREATE TABLE IF NOT EXISTS nervus_users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    updated_at TIMESTAMP NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE nervus_users ADD COLUMN IF NOT EXISTS nombre VARCHAR(100)`,
  `ALTER TABLE nervus_users ADD COLUMN IF NOT EXISTS emisor_id INTEGER`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_users_username ON nervus_users (lower(username))`,
  `CREATE TABLE IF NOT EXISTS nervus_emisores (
    id SERIAL PRIMARY KEY,
    codigo VARCHAR(40) NOT NULL,
    razon_social VARCHAR(100) NOT NULL,
    nombre_comercial VARCHAR(80),
    tipo_id VARCHAR(2) NOT NULL,
    cedula VARCHAR(12) NOT NULL,
    actividad VARCHAR(6) NOT NULL,
    correo VARCHAR(160) NOT NULL,
    telefono VARCHAR(20),
    provincia VARCHAR(1) NOT NULL,
    canton VARCHAR(2) NOT NULL,
    distrito VARCHAR(2) NOT NULL,
    barrio VARCHAR(5),
    otras_senas VARCHAR(250) NOT NULL,
    sucursal VARCHAR(3) NOT NULL DEFAULT '001',
    terminal VARCHAR(5) NOT NULL DEFAULT '00001',
    ambiente VARCHAR(12) NOT NULL DEFAULT 'pruebas',
    atv_usuario_enc TEXT,
    atv_clave_enc TEXT,
    certificado_enc TEXT,
    pin_enc TEXT,
    certificado_vence TIMESTAMPTZ,
    ultimo_fe INTEGER NOT NULL DEFAULT 0,
    ultimo_te INTEGER NOT NULL DEFAULT 0,
    ultimo_nc INTEGER NOT NULL DEFAULT 0,
    ultimo_nd INTEGER NOT NULL DEFAULT 0,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_emisores_codigo ON nervus_emisores (lower(codigo))`,
  // Dos emisores con la misma cédula, sucursal y terminal compartirían consecutivos
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_emisores_punto ON nervus_emisores (cedula, sucursal, terminal, ambiente)`,
  `CREATE TABLE IF NOT EXISTS nervus_api_keys (
    id SERIAL PRIMARY KEY,
    emisor_id INTEGER NOT NULL REFERENCES nervus_emisores(id),
    nombre VARCHAR(80) NOT NULL,
    prefijo VARCHAR(16) NOT NULL,
    huella VARCHAR(64) NOT NULL,
    webhook_url VARCHAR(300),
    webhook_secreto_enc TEXT,
    activa BOOLEAN NOT NULL DEFAULT TRUE,
    ultimo_uso TIMESTAMPTZ,
    revocada_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_api_keys_huella ON nervus_api_keys (huella)`,
  `CREATE INDEX IF NOT EXISTS idx_nervus_api_keys_emisor ON nervus_api_keys (emisor_id)`,
  `CREATE TABLE IF NOT EXISTS nervus_receptores (
    id SERIAL PRIMARY KEY,
    emisor_id INTEGER NOT NULL REFERENCES nervus_emisores(id),
    tipo_id VARCHAR(2) NOT NULL,
    identificacion VARCHAR(20) NOT NULL,
    nombre VARCHAR(100) NOT NULL,
    correo VARCHAR(160),
    telefono VARCHAR(20),
    actividad VARCHAR(6),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_receptores ON nervus_receptores (emisor_id, tipo_id, identificacion)`,
  `CREATE TABLE IF NOT EXISTS nervus_documentos (
    id SERIAL PRIMARY KEY,
    emisor_id INTEGER NOT NULL REFERENCES nervus_emisores(id),
    origen VARCHAR(10) NOT NULL,
    referencia VARCHAR(60) NOT NULL,
    huella_entrada VARCHAR(64) NOT NULL,
    tipo VARCHAR(2) NOT NULL,
    clave VARCHAR(50) NOT NULL,
    consecutivo VARCHAR(20) NOT NULL,
    estado VARCHAR(12) NOT NULL DEFAULT 'pendiente',
    fecha_emision TIMESTAMPTZ NOT NULL,
    receptor JSONB,
    moneda VARCHAR(3) NOT NULL DEFAULT 'CRC',
    tipo_cambio NUMERIC(18,5) NOT NULL DEFAULT 1,
    total_impuesto NUMERIC(18,5) NOT NULL,
    total_comprobante NUMERIC(18,5) NOT NULL,
    entrada JSONB NOT NULL,
    xml_firmado TEXT NOT NULL,
    respuesta_xml TEXT,
    mensaje_hacienda TEXT,
    doc_referencia_id INTEGER REFERENCES nervus_documentos(id),
    intentos INTEGER NOT NULL DEFAULT 0,
    proximo_intento TIMESTAMPTZ,
    ultimo_error TEXT,
    enviado_at TIMESTAMPTZ,
    resuelto_at TIMESTAMPTZ,
    correo_pendiente BOOLEAN NOT NULL DEFAULT FALSE,
    correo_enviado_at TIMESTAMPTZ,
    correo_error TEXT,
    correo_intentos INTEGER NOT NULL DEFAULT 0,
    webhook_pendiente BOOLEAN NOT NULL DEFAULT FALSE,
    webhook_intentos INTEGER NOT NULL DEFAULT 0,
    api_key_id INTEGER,
    usuario_id INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  // Una misma venta no se emite dos veces, aunque el proveedor reintente
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_documentos_referencia ON nervus_documentos (emisor_id, tipo, referencia)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_documentos_clave ON nervus_documentos (clave)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_nervus_documentos_consecutivo ON nervus_documentos (emisor_id, tipo, consecutivo)`,
  `CREATE INDEX IF NOT EXISTS idx_nervus_documentos_cola ON nervus_documentos (estado, proximo_intento) WHERE estado IN ('pendiente', 'enviado', 'error')`,
  `CREATE INDEX IF NOT EXISTS idx_nervus_documentos_emisor ON nervus_documentos (emisor_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_nervus_documentos_ref ON nervus_documentos (doc_referencia_id) WHERE doc_referencia_id IS NOT NULL`,
];

/** Crea o completa las tablas (idempotente) y deja la base sin usuarios por defecto. */
export async function prepararEsquema(
  ds: DataSource,
  env: NervusEnv,
): Promise<void> {
  const logger = new Logger('Esquema');
  for (const sql of TABLAS) await ds.query(sql);
  await apagarAdminDeFabrica(ds, logger);
  await crearPrimerAdmin(ds, env, logger);
}

/** La versión anterior creaba admin/admin2024: si sigue con esa clave, se desactiva. */
async function apagarAdminDeFabrica(ds: DataSource, logger: Logger) {
  const filas: { id: number; password_hash: string }[] = await ds.query(
    `SELECT id, password_hash FROM nervus_users WHERE lower(username) = 'admin' AND active = TRUE`,
  );
  for (const fila of filas) {
    if (await bcrypt.compare('admin2024', fila.password_hash)) {
      await ds.query(
        `UPDATE nervus_users SET active = FALSE, updated_at = now() WHERE id = $1`,
        [fila.id],
      );
      logger.warn(
        'El usuario admin con la clave de fábrica quedó desactivado.',
      );
    }
  }
  await ds.query(
    `UPDATE nervus_users SET role = 'admin' WHERE role = 'superadmin'`,
  );
}

async function crearPrimerAdmin(
  ds: DataSource,
  env: NervusEnv,
  logger: Logger,
) {
  const [{ activos }]: { activos: number }[] = await ds.query(
    `SELECT count(*)::int AS activos FROM nervus_users WHERE active = TRUE AND role = 'admin'`,
  );
  if (activos > 0) return;
  if (!env.primerAdmin) {
    logger.warn(
      'No hay administradores activos. Defina NERVUS_ADMIN_USER y NERVUS_ADMIN_PASSWORD y reinicie.',
    );
    return;
  }
  const hash = await bcrypt.hash(env.primerAdmin.clave, 12);
  await ds.query(
    `INSERT INTO nervus_users (username, password_hash, role, nombre) VALUES ($1, $2, 'admin', 'Administrador') ON CONFLICT DO NOTHING`,
    [env.primerAdmin.usuario, hash],
  );
  logger.log(`Administrador ${env.primerAdmin.usuario} creado.`);
}
