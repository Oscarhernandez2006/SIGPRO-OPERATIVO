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
import { SacrificioService } from './sacrificio.service';
import { StunDto } from './dto/stun.dto';
import { UndoDto } from './dto/undo.dto';
import { QuerySacrificioDto } from './dto/query-sacrificio.dto';
import { RequiereAccion } from '../../common/auth/acciones';

@UseGuards(JwtAuthGuard)
@Controller('sacrificio')
export class SacrificioController {
  constructor(private readonly service: SacrificioService) {}

  @Get()
  pendientes(@CurrentUser() user: AuthContext, @Query() query: QuerySacrificioDto) {
    return this.service.pendientes(user, query.date);
  }

  @Get(':id')
  findOne(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.findOne(user, id);
  }

  @Post(':id/stun')
  stun(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StunDto,
  ) {
    return this.service.stunNext(user, id, dto.sequence);
  }

  @RequiereAccion('/sacrificio', 'deshacer')
  @Post(':id/undo')
  undo(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UndoDto,
  ) {
    return this.service.undo(user, id, dto.pin, dto.sequence);
  }

  @RequiereAccion('/sacrificio', 'cerrar')
  @Patch(':id/cerrar')
  cerrar(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.cerrar(user, id);
  }
}
