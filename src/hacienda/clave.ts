import { randomInt } from 'crypto';
import { DocType } from './tipos';

/** Fecha y hora de Costa Rica (UTC-6, sin horario de verano) de un instante. */
export function partesFechaCR(fecha: Date): {
  dd: string;
  mm: string;
  yy: string;
} {
  const cr = new Date(fecha.getTime() - 6 * 60 * 60 * 1000);
  return {
    dd: String(cr.getUTCDate()).padStart(2, '0'),
    mm: String(cr.getUTCMonth() + 1).padStart(2, '0'),
    yy: String(cr.getUTCFullYear()).slice(-2),
  };
}

/** Consecutivo de 20 dígitos: sucursal (3) + terminal (5) + tipo (2) + número (10). */
export function generarConsecutivo(
  sucursal: string,
  terminal: string,
  tipo: DocType,
  numero: number,
): string {
  if (!Number.isInteger(numero) || numero < 1 || numero > 9_999_999_999)
    throw new Error(`Número de consecutivo fuera de rango: ${numero}`);
  return (
    sucursal.padStart(3, '0').slice(-3) +
    terminal.padStart(5, '0').slice(-5) +
    tipo +
    String(numero).padStart(10, '0')
  );
}

/**
 * Clave numérica de 50 dígitos: 506 + DDMMAA (hora de Costa Rica) + cédula (12) + consecutivo (20)
 * + situación (1 = normal) + código de seguridad (8).
 */
export function generarClave(
  fecha: Date,
  cedula: string,
  consecutivo: string,
  situacion: '1' | '2' | '3' = '1',
): string {
  const { dd, mm, yy } = partesFechaCR(fecha);
  const ced = cedula.replace(/\D/g, '').padStart(12, '0').slice(-12);
  const seguridad = String(randomInt(0, 100_000_000)).padStart(8, '0');
  const clave = `506${dd}${mm}${yy}${ced}${consecutivo}${situacion}${seguridad}`;
  if (!/^\d{50}$/.test(clave))
    throw new Error(`Clave inválida (${clave.length} dígitos)`);
  return clave;
}
