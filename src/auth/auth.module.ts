import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';
import { NERVUS_ENV } from '../config/env';
import type { NervusEnv } from '../config/env';
import { Usuario } from '../entities/usuario.entity';
import { Emisor } from '../entities/emisor.entity';
import {
  JwtAuthGuard,
  Roles,
  RolesGuard,
  UsuarioActual,
} from '../common/acceso';
import type { UsuarioSesion } from '../common/acceso';
import { AuthService } from './auth.service';
import {
  CambiarClaveDto,
  CrearUsuarioDto,
  EditarUsuarioDto,
  LoginDto,
} from './auth.dto';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    @Inject(NERVUS_ENV) env: NervusEnv,
    @InjectRepository(Usuario) private readonly usuarios: Repository<Usuario>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: env.jwtSecret,
      ignoreExpiration: false,
    });
  }

  /** Cada pedido lee el usuario: uno desactivado pierde el acceso de inmediato. */
  async validate(payload: { sub: number }): Promise<UsuarioSesion> {
    const user = await this.usuarios.findOne({
      where: { id: payload.sub, active: true },
    });
    if (!user)
      throw new UnauthorizedException(
        'Su sesión ya no es válida. Ingrese de nuevo.',
      );
    return {
      id: user.id,
      username: user.username,
      nombre: user.nombre ?? user.username,
      role: user.role,
      emisorId: user.emisorId,
    };
  }
}

@ApiTags('Panel: acceso')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  me(@UsuarioActual() user: UsuarioSesion) {
    return user;
  }

  @Post('cambiar-clave')
  @HttpCode(204)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async cambiarClave(
    @UsuarioActual() user: UsuarioSesion,
    @Body() dto: CambiarClaveDto,
  ) {
    await this.auth.cambiarClave(user.id, dto);
  }
}

@ApiTags('Panel: usuarios')
@ApiBearerAuth()
@Controller('usuarios')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class UsuariosController {
  constructor(private readonly auth: AuthService) {}

  @Get() listar() {
    return this.auth.listar();
  }
  @Post() crear(@Body() dto: CrearUsuarioDto) {
    return this.auth.crear(dto);
  }
  @Patch(':id') editar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EditarUsuarioDto,
    @UsuarioActual() user: UsuarioSesion,
  ) {
    return this.auth.editar(id, dto, user.id);
  }
}

@Module({
  imports: [
    PassportModule,
    TypeOrmModule.forFeature([Usuario, Emisor]),
    JwtModule.registerAsync({
      useFactory: (env: NervusEnv) => ({
        secret: env.jwtSecret,
        signOptions: { expiresIn: '8h' },
      }),
      inject: [NERVUS_ENV],
    }),
  ],
  providers: [AuthService, JwtStrategy, RolesGuard],
  controllers: [AuthController, UsuariosController],
  exports: [RolesGuard],
})
export class AuthModule {}
