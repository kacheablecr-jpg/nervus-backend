import { randomBytes } from 'crypto';
import { SecretBox } from './secret-box';
import { loadEnv } from '../config/env';
import {
  generarClave,
  generarConsecutivo,
  partesFechaCR,
} from '../hacienda/clave';
import { DocType } from '../hacienda/tipos';
import { firmarAviso, tocaIntento } from '../documentos/webhook.service';
import { leerRespuesta } from '../documentos/respuesta-hacienda';

describe('SecretBox (secretos cifrados)', () => {
  const box = new SecretBox(randomBytes(32));

  it('cifra y descifra; el texto guardado no contiene el secreto', () => {
    const sellado = box.encrypt('mi-pin-1234');
    expect(sellado).not.toContain('mi-pin-1234');
    expect(sellado.startsWith('v1.')).toBe(true);
    expect(box.decrypt(sellado)).toBe('mi-pin-1234');
  });

  it('un secreto alterado o con otra llave no se abre', () => {
    const sellado = box.encrypt('clave-atv');
    const partes = sellado.split('.');
    partes[3] = Buffer.from('otro').toString('base64');
    expect(() => box.decrypt(partes.join('.'))).toThrow();
    expect(() => new SecretBox(randomBytes(32)).decrypt(sellado)).toThrow();
  });
});

describe('loadEnv (configuración sin valores de respaldo)', () => {
  const completo = {
    DATABASE_URL: 'postgres://x',
    JWT_SECRET: 'a'.repeat(40),
    NERVUS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    PROVEEDOR_SISTEMAS: '3-101-123456',
  };

  it('sin JWT_SECRET, llave de cifrado o cédula del proveedor no arranca', () => {
    expect(() => loadEnv({})).toThrow(
      /JWT_SECRET[\s\S]*NERVUS_ENCRYPTION_KEY[\s\S]*PROVEEDOR_SISTEMAS/,
    );
    expect(() => loadEnv({ ...completo, JWT_SECRET: 'corto' })).toThrow(
      '32 caracteres',
    );
    expect(() =>
      loadEnv({ ...completo, NERVUS_ENCRYPTION_KEY: 'abc' }),
    ).toThrow('32 bytes');
    expect(() =>
      loadEnv({
        ...completo,
        NERVUS_ADMIN_USER: 'admin',
        NERVUS_ADMIN_PASSWORD: 'admin2024',
      }),
    ).toThrow('12 caracteres');
  });

  it('con todo completo arranca y deja la cédula solo en dígitos', () => {
    const env = loadEnv(completo);
    expect(env.proveedorSistemas).toBe('3101123456');
    expect(env.primerAdmin).toBeNull();
    expect(env.smtp).toBeNull();
  });
});

describe('clave y consecutivo', () => {
  it('la fecha de la clave es la de Costa Rica aunque en UTC ya sea otro día', () => {
    // 23:30 del 31-dic en Costa Rica = 05:30 del 1-ene en UTC
    expect(partesFechaCR(new Date('2027-01-01T05:30:00Z'))).toEqual({
      dd: '31',
      mm: '12',
      yy: '26',
    });
  });

  it('consecutivo de 20 dígitos y clave de 50 con la cédula y el consecutivo dentro', () => {
    const consecutivo = generarConsecutivo('001', '00001', DocType.FE, 42);
    expect(consecutivo).toBe('00100001010000000042');
    const clave = generarClave(
      new Date('2026-12-22T18:00:00Z'),
      '3-101-123456',
      consecutivo,
    );
    expect(clave).toMatch(/^506221226003101123456001000010100000000421\d{8}$/);
    expect(() => generarConsecutivo('001', '00001', DocType.FE, 0)).toThrow();
  });
});

describe('avisos (webhook) y respuesta de Hacienda', () => {
  it('la firma es HMAC del momento y el cuerpo: otro cuerpo da otra firma', () => {
    const a = firmarAviso('secreto', 1700000000, '{"a":1}');
    expect(a).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(firmarAviso('secreto', 1700000000, '{"a":2}')).not.toBe(a);
  });

  it('reintenta con espera creciente', () => {
    const hace = (ms: number) => new Date(Date.now() - ms);
    expect(tocaIntento(0, hace(0))).toBe(true);
    expect(tocaIntento(1, hace(10_000))).toBe(false);
    expect(tocaIntento(1, hace(31_000))).toBe(true);
    expect(tocaIntento(3, hace(100_000))).toBe(false);
  });

  it('lee el código y el motivo de la respuesta de Hacienda', () => {
    const xml =
      '<MensajeHacienda><Mensaje>3</Mensaje><DetalleMensaje>Este comprobante fue procesado &amp; rechazado: -110</DetalleMensaje></MensajeHacienda>';
    expect(leerRespuesta(Buffer.from(xml).toString('base64'))).toMatchObject({
      mensaje: '3',
      detalle: 'Este comprobante fue procesado & rechazado: -110',
    });
    expect(leerRespuesta(null)).toEqual({
      mensaje: null,
      detalle: null,
      xml: null,
    });
  });
});
