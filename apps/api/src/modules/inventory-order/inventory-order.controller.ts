import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AuthContext } from '../../common/auth/auth-context';
import { RequiereAccion } from '../../common/auth/acciones';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AnularInventoryOrderDto,
  CreateInventoryOrderDto,
  PinSupervisorDto,
  PuntearDto,
  QueryBodegasDto,
  QueryInventoryOrderDto,
  QueryOrdenesProduccionDto,
} from './inventory-order.dto';
import { InventoryOrderService } from './inventory-order.service';

@UseGuards(JwtAuthGuard)
@Controller('inventory-orders')
export class InventoryOrderController {
  constructor(private readonly service: InventoryOrderService) {}

  @Get('next-number')
  nextNumber(@CurrentUser() user: AuthContext) {
    return this.service.nextNumber(user);
  }

  @Get('ordenes-produccion')
  ordenesProduccion(@CurrentUser() user: AuthContext, @Query() query: QueryOrdenesProduccionDto) {
    return this.service.ordenesProduccion(user, query);
  }

  /** Bodegas con inventario (por cliente) para abrir una O.I. por bodega. */
  @Get('bodegas')
  bodegas(@CurrentUser() user: AuthContext, @Query() query: QueryBodegasDto) {
    return this.service.bodegas(user, query);
  }

  @Post()
  create(@CurrentUser() user: AuthContext, @Body() dto: CreateInventoryOrderDto) {
    return this.service.create(user, dto);
  }

  @Get()
  findAll(@CurrentUser() user: AuthContext, @Query() query: QueryInventoryOrderDto) {
    return this.service.findAll(user, query);
  }

  @Get(':id')
  detalle(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.detalle(user, id);
  }

  @Post(':id/puntear')
  puntear(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PuntearDto) {
    return this.service.puntear(user, id, dto.codigo);
  }

  @Delete(':id/items/:itemId/punteo')
  quitarPunteo(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
  ) {
    return this.service.quitarPunteo(user, id, itemId);
  }

  @RequiereAccion('/orden-inventario', 'cerrar')
  @Patch(':id/cerrar')
  cerrar(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.cerrar(user, id);
  }

  @RequiereAccion('/orden-inventario', 'anular')
  @Patch(':id/anular')
  anular(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AnularInventoryOrderDto,
  ) {
    return this.service.anular(user, id, dto);
  }

  @RequiereAccion('/orden-inventario', 'reabrir')
  @Patch(':id/reabrir')
  reabrir(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PinSupervisorDto) {
    return this.service.reabrir(user, id, dto.pin);
  }
}
