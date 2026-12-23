import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Emisor } from '../entities/emisor.entity';
import { ApiKey } from '../entities/api-key.entity';
import {
  JwtAuthGuard,
  Roles,
  RolesGuard,
  UsuarioActual,
  asegurarAcceso,
} from '../common/acceso';
import type { UsuarioSesion } from '../common/acceso';
import { EmisoresService } from './emisores.service';
import {
  CrearApiKeyDto,
  CredencialesDto,
  CrearEmisorDto,
  EditarApiKeyDto,
  EditarEmisorDto,
} from './emisores.dto';

@ApiTags('Panel: negocios')
@ApiBearerAuth()
@Controller('emisores')
@UseGuards(JwtAuthGuard, RolesGuard)
export class EmisoresController {
  constructor(private readonly emisores: EmisoresService) {}

  /** El administrador ve todos los negocios; un usuario de negocio, solo el suyo. */
  @Get()
  async listar(@UsuarioActual() user: UsuarioSesion) {
    if (user.role === 'admin') return this.emisores.listar();
    return user.emisorId ? [await this.emisores.obtener(user.emisorId)] : [];
  }

  @Get(':id')
  obtener(
    @UsuarioActual() user: UsuarioSesion,
    @Param('id', ParseIntPipe) id: number,
  ) {
    asegurarAcceso(user, id);
    return this.emisores.obtener(id);
  }

  @Post()
  @Roles('admin')
  crear(@Body() dto: CrearEmisorDto) {
    return this.emisores.crear(dto);
  }

  @Patch(':id')
  @Roles('admin')
  editar(@Param('id', ParseIntPipe) id: number, @Body() dto: EditarEmisorDto) {
    return this.emisores.editar(id, dto);
  }

  @Put(':id/credenciales')
  @Roles('admin')
  credenciales(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CredencialesDto,
  ) {
    return this.emisores.guardarCredenciales(id, dto);
  }

  @Get(':id/llaves')
  @Roles('admin')
  llaves(@Param('id', ParseIntPipe) id: number) {
    return this.emisores.listarLlaves(id);
  }

  @Post(':id/llaves')
  @Roles('admin')
  crearLlave(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CrearApiKeyDto,
  ) {
    return this.emisores.crearLlave(id, dto);
  }

  @Patch(':id/llaves/:llaveId')
  @Roles('admin')
  editarLlave(
    @Param('id', ParseIntPipe) id: number,
    @Param('llaveId', ParseIntPipe) llaveId: number,
    @Body() dto: EditarApiKeyDto,
  ) {
    return this.emisores.editarLlave(id, llaveId, dto);
  }

  @Delete(':id/llaves/:llaveId')
  @Roles('admin')
  @HttpCode(204)
  async revocarLlave(
    @Param('id', ParseIntPipe) id: number,
    @Param('llaveId', ParseIntPipe) llaveId: number,
  ) {
    await this.emisores.revocarLlave(id, llaveId);
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([Emisor, ApiKey])],
  providers: [EmisoresService, RolesGuard],
  controllers: [EmisoresController],
  exports: [EmisoresService],
})
export class EmisoresModule {}
