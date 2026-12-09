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
import { PielesService } from './pieles.service';
import { EditarPielDto, RegistrarPielDto } from './dto/registrar-piel.dto';
import { RegistrarLoteDto } from './dto/registrar-lote.dto';
import { RequiereAccion } from '../../common/auth/acciones';

@UseGuards(JwtAuthGuard)
@Controller('pieles')
export class PielesController {
  constructor(private readonly service: PielesService) {}

  @Get('lotes')
  lotes(@CurrentUser() user: AuthContext, @Query('date') date?: string) {
    return this.service.lotes(user, date);
  }

  @Get('lotes/:id')
  loteDetail(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.loteDetail(user, id);
  }

  @RequiereAccion('/pieles', 'cerrar')
  @Patch('lotes/:id/cerrar')
  cerrar(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.cerrar(user, id);
  }

  @Get('pendientes')
  pendientes(
    @CurrentUser() user: AuthContext,
    @Query('date') date?: string,
  ) {
    return this.service.pendientes(user, date);
  }

  @Get('pesados')
  pesados(@CurrentUser() user: AuthContext, @Query('date') date?: string) {
    return this.service.pesados(user, date);
  }

  @Post()
  registrar(@CurrentUser() user: AuthContext, @Body() dto: RegistrarPielDto) {
    return this.service.registrar(user, dto);
  }

  @RequiereAccion('/pieles', 'editar')
  @Patch(':eventoId')
  editar(
    @CurrentUser() user: AuthContext,
    @Param('eventoId', ParseUUIDPipe) eventoId: string,
    @Body() dto: EditarPielDto,
  ) {
    return this.service.editar(user, eventoId, dto.pesoKg);
  }

  @Post('lote')
  registrarLote(
    @CurrentUser() user: AuthContext,
    @Body() dto: RegistrarLoteDto,
  ) {
    return this.service.registrarLote(user, dto);
  }
}
