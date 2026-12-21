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
import {
  BuscarEtiquetaAcondDto,
  CerrarCanastillaAcondDto,
  CreateConditioningOrderDto,
  CrearEtiquetaAcondDto,
  EstadoRotuladoAcondDto,
  QueryConditioningOrderDto,
  QueryEtiquetasAcondDto,
} from './conditioning-order.dto';
import { ConditioningOrderService } from './conditioning-order.service';
import { RequiereAccion } from '../../common/auth/acciones';

@UseGuards(JwtAuthGuard)
@Controller('conditioning-orders')
export class ConditioningOrderController {
  constructor(private readonly service: ConditioningOrderService) {}

  @Get('next-number')
  nextNumber(@CurrentUser() user: AuthContext) {
    return this.service.nextNumber(user);
  }

  @Post()
  create(@CurrentUser() user: AuthContext, @Body() dto: CreateConditioningOrderDto) {
    return this.service.create(user, dto);
  }

  @Get()
  findAll(@CurrentUser() user: AuthContext, @Query() query: QueryConditioningOrderDto) {
    return this.service.findAll(user, query);
  }

  @Get('rotulado/etiqueta')
  buscarEtiqueta(@CurrentUser() user: AuthContext, @Query() query: BuscarEtiquetaAcondDto) {
    return this.service.buscarEtiqueta(user, query.codigo);
  }

  @RequiereAccion('/rotulado-acondicionamiento', 'eliminar')
  @Delete('etiquetas/:etiquetaId')
  borrarEtiqueta(
    @CurrentUser() user: AuthContext,
    @Param('etiquetaId', ParseUUIDPipe) etiquetaId: string,
    @Query('reabrir') reabrir?: string,
  ) {
    return this.service.borrarEtiqueta(user, etiquetaId, reabrir === 'true');
  }

  @Post('canastillas/:canastillaId/cerrar')
  cerrarCanastilla(
    @CurrentUser() user: AuthContext,
    @Param('canastillaId', ParseUUIDPipe) canastillaId: string,
    @Body() dto: CerrarCanastillaAcondDto,
  ) {
    return this.service.cerrarCanastilla(user, canastillaId, dto.estacion);
  }

  @Get(':id/rotulado/estado')
  estado(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: EstadoRotuladoAcondDto,
  ) {
    return this.service.estado(user, id, query.productId, query.estacion);
  }

  @Post(':id/rotulado/tirilla/codigo-canastilla')
  codigoCanastillaTirilla(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CerrarCanastillaAcondDto,
  ) {
    return this.service.codigoCanastillaTirilla(user, id, dto.estacion);
  }

  @Get(':id/resumen')
  resumen(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.resumen(user, id);
  }

  @Get(':id/etiquetas')
  etiquetas(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: QueryEtiquetasAcondDto,
  ) {
    return this.service.etiquetas(user, id, query.productId);
  }

  @Post(':id/etiquetas')
  crearEtiqueta(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CrearEtiquetaAcondDto,
  ) {
    return this.service.crearEtiqueta(user, id, dto);
  }

  @RequiereAccion('/rotulado-acondicionamiento', 'cerrar')
  @Patch(':id/cerrar')
  cerrar(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cerrar(user, id);
  }
}
