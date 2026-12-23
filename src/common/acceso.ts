import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  createParamDecorator,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Rol } from '../entities/usuario.entity';

/** Usuario del panel ya validado por el JWT. */
export interface UsuarioSesion {
  id: number;
  username: string;
  nombre: string;
  role: Rol;
  emisorId: number | null;
}

export const UsuarioActual = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UsuarioSesion =>
    ctx.switchToHttp().getRequest<{ user: UsuarioSesion }>().user,
);

/** Sesión del panel (JWT). */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}

const ROLES = 'nervus_roles';
/** Solo estos roles pueden usar la ruta. */
export const Roles = (...roles: Rol[]) => SetMetadata(ROLES, roles);

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Rol[] | undefined>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles?.length) return true;
    const user = ctx.switchToHttp().getRequest<{ user?: UsuarioSesion }>().user;
    if (!user || !roles.includes(user.role))
      throw new ForbiddenException('No tiene permiso para esta acción.');
    return true;
  }
}

/** El administrador entra a cualquier emisor; un usuario de negocio, solo al suyo. */
export function asegurarAcceso(user: UsuarioSesion, emisorId: number): void {
  if (user.role === 'admin') return;
  if (user.emisorId !== emisorId)
    throw new ForbiddenException('No tiene acceso a ese negocio.');
}
