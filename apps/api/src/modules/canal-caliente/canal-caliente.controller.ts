import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AuthContext } from '../../common/auth/auth-context';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CanalCalienteService } from './canal-caliente.service';
import { SetTipoDto } from './dto/set-tipo.dto';
import { SetConColaDto } from './dto/set-con-cola.dto';
import { RegistrarCanalDto } from './dto/registrar-canal.dto';
import { ClasificarAnimalDto } from './dto/clasificar-animal.dto';
import { ClasificarPiezaDto } from './dto/clasificar-pieza.dto';
import { EditarPiezaDto } from './dto/editar-pieza.dto';
import { RequiereAccion } from '../../common/auth/acciones';

@UseGuards(JwtAuthGuard)
@Controller('canal-caliente')
export class CanalCalienteController {
  constructor(private readonly service: CanalCalienteService) {}

  @Get('lotes')
  lotes(@CurrentUser() user: AuthContext, @Query('date') date?: string) {
    return this.service.lotes(user, date);
  }

  @Get('animales')
  animales(@CurrentUser() user: AuthContext, @Query('date') date?: string) {
    return this.service.animales(user, date);
  }

  @Get('piezas')
  piezas(@CurrentUser() user: AuthContext, @Query('date') date?: string) {
    return this.service.piezas(user, date);
  }

  @Get('reporte')
  reporte(@CurrentUser() user: AuthContext, @Query('date') date?: string) {
    return this.service.reporte(user, date);
  }

  @Get('lotes/:id')
  loteDetail(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.loteDetail(user, id);
  }

  @RequiereAccion('/canal-caliente', 'cerrar')
  @Patch('lotes/:id/cerrar')
  cerrar(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.cerrar(user, id);
  }

  @Patch('animales/:eventoId/tipo')
  setTipo(
    @CurrentUser() user: AuthContext,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
    @Body() dto: SetTipoDto,
  ) {
    return this.service.setTipo(user, eventoId, dto.tipo);
  }

  @Patch('animales/:eventoId/con-cola')
  setConCola(
    @CurrentUser() user: AuthContext,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
    @Body() dto: SetConColaDto,
  ) {
    return this.service.setConCola(user, eventoId, dto.conCola);
  }

  @Patch('animales/:eventoId')
  clasificarAnimal(
    @CurrentUser() user: AuthContext,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
    @Body() dto: ClasificarAnimalDto,
  ) {
    return this.service.clasificarAnimal(user, eventoId, dto);
  }

  @RequiereAccion('/canal-caliente', 'editar')
  @Patch('piezas/:piezaId/editar')
  editarPieza(
    @CurrentUser() user: AuthContext,
    @Param('piezaId', ParseUUIDPipe) piezaId: string,
    @Body() dto: EditarPiezaDto,
  ) {
    return this.service.editarPieza(user, piezaId, dto);
  }

  @Patch('piezas/:piezaId')
  clasificarPieza(
    @CurrentUser() user: AuthContext,
    @Param('piezaId', ParseUUIDPipe) piezaId: string,
    @Body() dto: ClasificarPiezaDto,
  ) {
    return this.service.clasificarPieza(user, piezaId, dto);
  }

  @Post()
  registrar(
    @CurrentUser() user: AuthContext,
    @Body() dto: RegistrarCanalDto,
  ) {
    return this.service.registrar(user, dto);
  }

  @Post('undo/:piezaId')
  deshacer(
    @CurrentUser() user: AuthContext,
    @Param('piezaId', ParseUUIDPipe) piezaId: string,
  ) {
    return this.service.deshacer(user, piezaId);
  }
}
