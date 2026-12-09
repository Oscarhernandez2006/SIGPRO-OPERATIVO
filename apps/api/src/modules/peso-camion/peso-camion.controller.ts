import {
  Body,
  Controller,
  Delete,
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
import { SavePesoCamionDto } from './dto/save-peso-camion.dto';
import { QueryPesoCamionDto } from './dto/query-peso-camion.dto';
import { PesoCamionService } from './peso-camion.service';
import { RequiereAccion } from '../../common/auth/acciones';

@UseGuards(JwtAuthGuard)
@Controller('peso-camion')
export class PesoCamionController {
  constructor(private readonly service: PesoCamionService) {}

  @Get('next-reference')
  nextReference(@CurrentUser() user: AuthContext) {
    return this.service.nextReference(user);
  }

  @Get('next-temp')
  nextTempGuia(@CurrentUser() user: AuthContext) {
    return this.service.nextTempGuia(user);
  }

  @Post()
  create(@CurrentUser() user: AuthContext, @Body() dto: SavePesoCamionDto) {
    return this.service.create(user, dto);
  }

  @Get()
  findAll(
    @CurrentUser() user: AuthContext,
    @Query() query: QueryPesoCamionDto,
  ) {
    return this.service.findAll(user, query.status, query.pieStatus);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(user, id);
  }

  @RequiereAccion('/peso-en-camion', 'editar')
  @Patch(':id')
  update(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavePesoCamionDto,
  ) {
    return this.service.update(user, id, dto);
  }

  @RequiereAccion('/peso-en-camion', 'cerrar')
  @Patch(':id/close')
  close(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.close(user, id);
  }

  @RequiereAccion('/peso-en-pie', 'cerrar')
  @Patch(':id/close-pie')
  closePie(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.closePie(user, id);
  }

  @RequiereAccion('/peso-en-camion', 'eliminar')
  @Delete(':id')
  remove(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(user, id);
  }
}
