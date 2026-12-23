import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash, randomBytes } from 'crypto';
import { Emisor } from '../entities/emisor.entity';
import { ApiKey } from '../entities/api-key.entity';
import { SecretBox } from '../common/secret-box';
import { errorDeBase } from '../common/errores-db';
import { SignerService } from '../hacienda/signer.service';
import { HaciendaEnv } from '../hacienda/tipos';
import {
  CrearApiKeyDto,
  CredencialesDto,
  CrearEmisorDto,
  EditarApiKeyDto,
  EditarEmisorDto,
} from './emisores.dto';

/** Credenciales ya descifradas para emitir (solo se usan en memoria). */
export interface CredencialesEmisor {
  atvUsuario: string;
  atvClave: string;
  certificadoB64: string;
  pin: string;
}

export const huellaDeLlave = (llave: string) =>
  createHash('sha256').update(llave).digest('hex');

@Injectable()
export class EmisoresService {
  constructor(
    @InjectRepository(Emisor) private readonly emisores: Repository<Emisor>,
    @InjectRepository(ApiKey) private readonly llaves: Repository<ApiKey>,
    private readonly box: SecretBox,
    private readonly signer: SignerService,
  ) {}

  async listar() {
    const lista = await this.emisores.find({ order: { razonSocial: 'ASC' } });
    return lista.map((e) => this.publico(e));
  }

  async obtener(id: number) {
    return this.publico(await this.buscar(id));
  }

  async buscar(id: number): Promise<Emisor> {
    const emisor = await this.emisores.findOne({ where: { id } });
    if (!emisor) throw new NotFoundException('El negocio no fue encontrado.');
    return emisor;
  }

  async crear(dto: CrearEmisorDto) {
    const emisor = this.emisores.create({
      ...dto,
      codigo: dto.codigo.toLowerCase(),
      nombreComercial: dto.nombreComercial ?? null,
      telefono: dto.telefono ?? null,
      barrio: dto.barrio ?? null,
      sucursal: dto.sucursal ?? '001',
      terminal: dto.terminal ?? '00001',
      ambiente: dto.ambiente ?? HaciendaEnv.STAGING,
    });
    return this.publico(
      await this.emisores
        .save(emisor)
        .catch((e) => errorDeBase(e, 'crearEmisor')),
    );
  }

  async editar(id: number, dto: EditarEmisorDto) {
    const emisor = await this.buscar(id);
    const yaEmitio =
      emisor.ultimoFe + emisor.ultimoTe + emisor.ultimoNc + emisor.ultimoNd > 0;
    for (const campo of ['cedula', 'sucursal', 'terminal', 'tipoId'] as const) {
      if (
        yaEmitio &&
        dto[campo] !== undefined &&
        dto[campo] !== emisor[campo]
      ) {
        throw new BadRequestException(
          'Este negocio ya emitió comprobantes: la cédula, la sucursal y la terminal no se pueden cambiar. Cree otro punto de emisión.',
        );
      }
    }
    if (
      yaEmitio &&
      dto.ambiente !== undefined &&
      dto.ambiente !== emisor.ambiente
    ) {
      throw new BadRequestException(
        'Este negocio ya emitió comprobantes en este ambiente. Para pasar a producción, cree el negocio en producción.',
      );
    }
    const { codigo, ...resto } = dto;
    await this.emisores
      .update(id, {
        ...resto,
        ...(codigo ? { codigo: codigo.toLowerCase() } : {}),
      })
      .catch((e) => errorDeBase(e, 'editarEmisor'));
    return this.obtener(id);
  }

  /** Guarda ATV y certificado cifrados. El certificado se abre con su PIN antes de guardarlo. */
  async guardarCredenciales(id: number, dto: CredencialesDto) {
    const emisor = await this.buscar(id);
    const cambios: Partial<Emisor> = {};
    if (dto.atvUsuario !== undefined)
      cambios.atvUsuarioEnc = dto.atvUsuario.trim()
        ? this.box.encrypt(dto.atvUsuario.trim())
        : null;
    if (dto.atvClave !== undefined)
      cambios.atvClaveEnc = dto.atvClave
        ? this.box.encrypt(dto.atvClave)
        : null;
    if (dto.certificadoB64 !== undefined || dto.pin !== undefined) {
      const cert =
        dto.certificadoB64?.replace(/\s/g, '') ??
        this.box.open(emisor.certificadoEnc);
      const pin = dto.pin ?? this.box.open(emisor.pinEnc);
      if (!cert || !pin)
        throw new BadRequestException(
          'Para el certificado hacen falta el archivo .p12 y su PIN.',
        );
      const vence = this.signer.vencimiento(cert, pin);
      if (vence.getTime() < Date.now())
        throw new BadRequestException(
          `El certificado venció el ${vence.toISOString().slice(0, 10)}.`,
        );
      cambios.certificadoEnc = this.box.encrypt(cert);
      cambios.pinEnc = this.box.encrypt(pin);
      cambios.certificadoVence = vence;
    }
    await this.emisores.update(id, cambios);
    return this.obtener(id);
  }

  /** Para emitir: descifra las credenciales o dice cuál falta. */
  credenciales(emisor: Emisor): CredencialesEmisor {
    const faltan = [
      !emisor.atvUsuarioEnc && 'usuario de ATV',
      !emisor.atvClaveEnc && 'clave de ATV',
      !emisor.certificadoEnc && 'certificado',
      !emisor.pinEnc && 'PIN del certificado',
    ].filter(Boolean);
    if (faltan.length)
      throw new BadRequestException(
        `El negocio no tiene completa la configuración de Hacienda: falta ${faltan.join(', ')}.`,
      );
    return {
      atvUsuario: this.box.decrypt(emisor.atvUsuarioEnc!),
      atvClave: this.box.decrypt(emisor.atvClaveEnc!),
      certificadoB64: this.box.decrypt(emisor.certificadoEnc!),
      pin: this.box.decrypt(emisor.pinEnc!),
    };
  }

  // ── Llaves de integración ─────────────────────────────────────────────

  async listarLlaves(emisorId: number) {
    await this.buscar(emisorId);
    const lista = await this.llaves.find({
      where: { emisorId },
      order: { createdAt: 'DESC' },
    });
    return lista.map((k) => this.llavePublica(k));
  }

  /** La llave completa y el secreto del aviso se muestran solo esta vez. */
  async crearLlave(emisorId: number, dto: CrearApiKeyDto) {
    const emisor = await this.buscar(emisorId);
    const prefijoAmbiente =
      emisor.ambiente === HaciendaEnv.PRODUCTION ? 'nvs_live_' : 'nvs_test_';
    const llave = prefijoAmbiente + randomBytes(32).toString('base64url');
    const secretoWebhook = dto.webhookUrl
      ? randomBytes(32).toString('base64url')
      : null;
    const guardada = await this.llaves.save(
      this.llaves.create({
        emisorId,
        nombre: dto.nombre.trim(),
        prefijo: llave.slice(0, 16),
        huella: huellaDeLlave(llave),
        webhookUrl: dto.webhookUrl ?? null,
        webhookSecretoEnc: secretoWebhook
          ? this.box.encrypt(secretoWebhook)
          : null,
      }),
    );
    return { ...this.llavePublica(guardada), llave, secretoWebhook };
  }

  async editarLlave(emisorId: number, id: number, dto: EditarApiKeyDto) {
    const llave = await this.buscarLlave(emisorId, id);
    const nuevoSecreto =
      dto.webhookUrl && !llave.webhookSecretoEnc
        ? randomBytes(32).toString('base64url')
        : null;
    await this.llaves.update(id, {
      webhookUrl: dto.webhookUrl ?? null,
      ...(dto.webhookUrl
        ? nuevoSecreto
          ? { webhookSecretoEnc: this.box.encrypt(nuevoSecreto) }
          : {}
        : { webhookSecretoEnc: null }),
    });
    return {
      ...this.llavePublica(await this.buscarLlave(emisorId, id)),
      secretoWebhook: nuevoSecreto,
    };
  }

  async revocarLlave(emisorId: number, id: number) {
    await this.buscarLlave(emisorId, id);
    await this.llaves.update(id, { activa: false, revocadaAt: new Date() });
  }

  private async buscarLlave(emisorId: number, id: number) {
    const llave = await this.llaves.findOne({ where: { id, emisorId } });
    if (!llave) throw new NotFoundException('La llave no fue encontrada.');
    return llave;
  }

  private llavePublica(k: ApiKey) {
    return {
      id: k.id,
      nombre: k.nombre,
      prefijo: k.prefijo,
      webhookUrl: k.webhookUrl,
      activa: k.activa,
      ultimoUso: k.ultimoUso,
      revocadaAt: k.revocadaAt,
      createdAt: k.createdAt,
    };
  }

  /** Lo que se muestra del negocio: nunca los secretos, solo si están cargados. */
  publico(e: Emisor) {
    const { atvUsuarioEnc, atvClaveEnc, certificadoEnc, pinEnc, ...datos } = e;
    return {
      ...datos,
      configuracion: {
        atvUsuario: !!atvUsuarioEnc,
        atvClave: !!atvClaveEnc,
        certificado: !!certificadoEnc && !!pinEnc,
        certificadoVence: e.certificadoVence,
        listo: !!(atvUsuarioEnc && atvClaveEnc && certificadoEnc && pinEnc),
      },
    };
  }
}
