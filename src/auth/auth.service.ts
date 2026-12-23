import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { Usuario } from '../entities/usuario.entity';
import { Emisor } from '../entities/emisor.entity';
import { errorDeBase } from '../common/errores-db';
import {
  CambiarClaveDto,
  CrearUsuarioDto,
  EditarUsuarioDto,
  LoginDto,
} from './auth.dto';

/** Hash de una clave cualquiera: compara aunque el usuario no exista, para no revelar cuáles existen. */
const HASH_FALSO = bcrypt.hashSync('nervus-usuario-inexistente', 12);

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(Usuario) private readonly usuarios: Repository<Usuario>,
    @InjectRepository(Emisor) private readonly emisores: Repository<Emisor>,
    private readonly jwt: JwtService,
  ) {}

  async login(dto: LoginDto) {
    const user = await this.usuarios
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('lower(u.username) = lower(:username) AND u.active = TRUE', {
        username: dto.username.trim(),
      })
      .getOne();
    const valida = await bcrypt.compare(
      dto.password,
      user?.passwordHash ?? HASH_FALSO,
    );
    if (!user || !valida)
      throw new UnauthorizedException('Usuario o contraseña incorrectos.');
    const token = this.jwt.sign({ sub: user.id });
    return { access_token: token, user: this.publico(user) };
  }

  async cambiarClave(userId: number, dto: CambiarClaveDto) {
    const user = await this.usuarios
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :id', { id: userId })
      .getOne();
    if (!user || !(await bcrypt.compare(dto.actual, user.passwordHash)))
      throw new BadRequestException('La contraseña actual no es correcta.');
    await this.usuarios.update(userId, {
      passwordHash: await bcrypt.hash(dto.nueva, 12),
    });
  }

  async listar() {
    const lista = await this.usuarios.find({ order: { username: 'ASC' } });
    return lista.map((u) => this.publico(u));
  }

  async crear(dto: CrearUsuarioDto) {
    const emisorId = await this.emisorDelRol(dto.role, dto.emisorId);
    const user = this.usuarios.create({
      username: dto.username.trim(),
      nombre: dto.nombre.trim(),
      role: dto.role,
      emisorId,
      passwordHash: await bcrypt.hash(dto.password, 12),
      active: true,
    });
    const guardado = await this.usuarios
      .save(user)
      .catch((e) => errorDeBase(e, 'crearUsuario'));
    return this.publico(guardado);
  }

  async editar(id: number, dto: EditarUsuarioDto, actorId: number) {
    const user = await this.usuarios.findOne({ where: { id } });
    if (!user) throw new NotFoundException('El usuario no fue encontrado.');
    if (id === actorId && dto.active === false)
      throw new BadRequestException('No puede desactivar su propio usuario.');
    const cambios: Partial<Usuario> = {};
    if (dto.nombre !== undefined) cambios.nombre = dto.nombre.trim();
    if (dto.active !== undefined) cambios.active = dto.active;
    if (dto.password)
      cambios.passwordHash = await bcrypt.hash(dto.password, 12);
    await this.usuarios.update(id, cambios);
    return this.publico((await this.usuarios.findOne({ where: { id } }))!);
  }

  private async emisorDelRol(
    role: string,
    emisorId?: number,
  ): Promise<number | null> {
    if (role === 'admin') return null;
    if (!emisorId)
      throw new BadRequestException(
        'Un usuario de negocio necesita su negocio.',
      );
    if (!(await this.emisores.exists({ where: { id: emisorId } })))
      throw new BadRequestException('El negocio no existe.');
    return emisorId;
  }

  private publico(u: Usuario) {
    return {
      id: u.id,
      username: u.username,
      nombre: u.nombre,
      role: u.role,
      emisorId: u.emisorId,
      active: u.active,
    };
  }
}
