import { BadRequestException, ConflictException, Logger } from '@nestjs/common';

const logger = new Logger('BaseDeDatos');

/** Lo que trae un error de Node o de PostgreSQL (pg). */
export interface ErrorConDatos {
  message?: string;
  stack?: string;
  status?: number;
  code?: string;
  detail?: string;
  constraint?: string;
  column?: string;
}

export function datosDeError(err: unknown): ErrorConDatos {
  return err && typeof err === 'object' ? err : {};
}

/** Mensaje de un error cualquiera, para registros. */
export function mensajeDe(err: unknown): string {
  return datosDeError(err).message ?? String(err);
}

/** Convierte un error de PostgreSQL en un mensaje claro para el usuario. */
export function errorDeBase(error: unknown, contexto: string): never {
  const err = datosDeError(error);
  if (err.status) throw error;
  logger.error(`${contexto}: ${err.message}`, err.stack);
  if (err.code === '23505') {
    const detalle = String(err.detail ?? err.constraint ?? '');
    if (detalle.includes('username'))
      throw new ConflictException('Ese nombre de usuario ya está en uso.');
    if (detalle.includes('codigo'))
      throw new ConflictException('Ya existe un negocio con ese código.');
    if (detalle.includes('punto') || detalle.includes('cedula'))
      throw new ConflictException(
        'Ya existe un negocio con esa cédula, sucursal y terminal en ese ambiente.',
      );
    if (detalle.includes('identificacion') || detalle.includes('receptores'))
      throw new ConflictException('Ese cliente ya está registrado.');
    throw new ConflictException('Ya existe un registro con esos datos.');
  }
  if (err.code === '23503')
    throw new BadRequestException('El registro está ligado a otros datos.');
  if (err.code === '23502')
    throw new BadRequestException(`Falta el dato "${err.column}".`);
  throw new BadRequestException(
    'No se pudo completar la operación. Intente de nuevo.',
  );
}
