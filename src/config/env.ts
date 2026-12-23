/** Configuración de Nervus. Sin los valores obligatorios el servidor no arranca: no hay claves de respaldo. */
export interface NervusEnv {
  databaseUrl: string;
  databaseSsl: boolean;
  jwtSecret: string;
  /** Llave de 32 bytes con que se cifran certificados, PIN y claves de ATV */
  encryptionKey: Buffer;
  /** Cédula del proveedor del sistema que va en cada comprobante (ProveedorSistemas, v4.4) */
  proveedorSistemas: string;
  corsOrigins: string[];
  port: number;
  smtp: {
    host: string;
    port: number;
    user?: string;
    pass?: string;
    from: string;
    secure: boolean;
  } | null;
  /** Primer administrador: solo se usa si la base no tiene ningún usuario */
  primerAdmin: { usuario: string; clave: string } | null;
}

export const NERVUS_ENV = Symbol('NERVUS_ENV');

export function loadEnv(env: NodeJS.ProcessEnv = process.env): NervusEnv {
  const errores: string[] = [];
  const obligatorio = (nombre: string) => {
    const v = env[nombre]?.trim();
    if (!v) errores.push(`Falta ${nombre}.`);
    return v ?? '';
  };

  const databaseUrl = obligatorio('DATABASE_URL');
  const jwtSecret = obligatorio('JWT_SECRET');
  if (jwtSecret && jwtSecret.length < 32)
    errores.push('JWT_SECRET debe tener al menos 32 caracteres.');

  const llave = obligatorio('NERVUS_ENCRYPTION_KEY');
  const encryptionKey = Buffer.from(llave, 'base64');
  if (llave && encryptionKey.length !== 32)
    errores.push(
      'NERVUS_ENCRYPTION_KEY debe ser 32 bytes en base64 (openssl rand -base64 32).',
    );

  const proveedorSistemas = obligatorio('PROVEEDOR_SISTEMAS').replace(
    /\D/g,
    '',
  );
  if (env.PROVEEDOR_SISTEMAS && !/^\d{9,12}$/.test(proveedorSistemas))
    errores.push('PROVEEDOR_SISTEMAS debe ser una cédula de 9 a 12 dígitos.');

  const smtpHost = env.SMTP_HOST?.trim();
  const smtpFrom = env.SMTP_FROM?.trim();
  if (smtpHost && !smtpFrom)
    errores.push(
      'Con SMTP_HOST hace falta SMTP_FROM (correo que envía los comprobantes).',
    );

  const adminUsuario = env.NERVUS_ADMIN_USER?.trim();
  const adminClave = env.NERVUS_ADMIN_PASSWORD ?? '';
  if (adminUsuario && adminClave.length < 12)
    errores.push('NERVUS_ADMIN_PASSWORD debe tener al menos 12 caracteres.');

  if (errores.length)
    throw new Error(
      `Configuración incompleta de Nervus:\n- ${errores.join('\n- ')}`,
    );

  const smtpPort = Number(env.SMTP_PORT ?? 587);
  return {
    databaseUrl,
    databaseSsl: env.DATABASE_SSL !== 'false',
    jwtSecret,
    encryptionKey,
    proveedorSistemas,
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:3001')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    port: Number(env.PORT ?? 4000),
    smtp: smtpHost
      ? {
          host: smtpHost,
          port: smtpPort,
          user: env.SMTP_USER,
          pass: env.SMTP_PASS,
          from: smtpFrom!,
          secure: smtpPort === 465,
        }
      : null,
    primerAdmin: adminUsuario
      ? { usuario: adminUsuario, clave: adminClave }
      : null,
  };
}
