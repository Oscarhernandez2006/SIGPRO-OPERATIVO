import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import type { AuthContext } from '../../common/auth/auth-context';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PinSupervisorDto } from '../canal-receipt/dto/create-canal-receipt-item.dto';
import { InventariosService } from './inventarios.service';
import { RequiereAccion } from '../../common/auth/acciones';
import { MODULO_ETIQUETAS } from '../../common/auth/modulos';

@UseGuards(JwtAuthGuard)
@Controller('inventarios')
export class InventariosController {
  constructor(private readonly service: InventariosService) {}

  @Get('pieza')
  pieza(@CurrentUser() user: AuthContext, @Query('barcode') barcode = '') {
    return this.service.piezaPorBarcode(user, barcode);
  }

  @Get('resumen')
  resumen(@CurrentUser() user: AuthContext) {
    return this.service.resumen(user);
  }

  @Get('cavas/:cava')
  cava(
    @CurrentUser() user: AuthContext,
    @Param('cava') cava: string,
    @Query('date') date?: string,
  ) {
    return this.service.cava(user, cava, date);
  }

  @Get('bodegas')
  bodegas(@CurrentUser() user: AuthContext) {
    return this.service.bodegas(user);
  }

  @Get('general-productos')
  generalProductos(@CurrentUser() user: AuthContext) {
    return this.service.generalProductos(user);
  }

  @Get('general-productos/:clienteId')
  generalProductosCliente(@CurrentUser() user: AuthContext, @Param('clienteId', ParseUUIDPipe) clienteId: string) {
    return this.service.generalProductosCliente(user, clienteId);
  }

  @Get('general-productos/:clienteId/productos/:codigo')
  generalProductosClienteProducto(
    @CurrentUser() user: AuthContext,
    @Param('clienteId', ParseUUIDPipe) clienteId: string,
    @Param('codigo') codigo: string,
  ) {
    return this.service.generalProductosClienteProducto(user, clienteId, codigo);
  }

  @Get('bodegas/:id')
  bodega(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.bodega(user, id);
  }

  @Get('canales/:piezaId/trazabilidad')
  trazabilidadCanal(
    @CurrentUser() user: AuthContext,
    @Param('piezaId', ParseUUIDPipe) piezaId: string,
  ) {
    return this.service.trazabilidadCanal(user, piezaId);
  }

  @Get('etiquetas/buscar')
  buscarEtiqueta(@CurrentUser() user: AuthContext, @Query('codigo') codigo = '') {
    return this.service.buscarEtiquetaPorCodigo(user, codigo);
  }

  @Get('etiquetas/:id/trazabilidad')
  trazabilidadEtiqueta(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.trazabilidadEtiqueta(user, id);
  }

  @RequiereAccion(MODULO_ETIQUETAS, 'eliminar')
  @Delete('etiquetas/canastilla/:codigo')
  eliminarCanastilla(
    @CurrentUser() user: AuthContext,
    @Param('codigo') codigo: string,
    @Body() dto: PinSupervisorDto,
  ) {
    return this.service.eliminarCanastilla(user, codigo, dto.pin);
  }

  @RequiereAccion(MODULO_ETIQUETAS, 'eliminar')
  @Delete('etiquetas/:id')
  eliminarEtiqueta(
    @CurrentUser() user: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PinSupervisorDto,
  ) {
    return this.service.eliminarEtiqueta(user, id, dto.pin);
  }

  @Get('clientes/:clienteId/etiquetas-eliminadas')
  etiquetasEliminadas(@CurrentUser() user: AuthContext, @Param('clienteId', ParseUUIDPipe) clienteId: string) {
    return this.service.etiquetasEliminadas(user, clienteId);
  }

  @Get('recibos-canal/:id/trazabilidad')
  trazabilidadReciboCanal(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.trazabilidadReciboCanal(user, id);
  }

  @Get('recibos-posta/:id/trazabilidad')
  trazabilidadReciboPosta(@CurrentUser() user: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.trazabilidadReciboPosta(user, id);
  }

  @Get('cavas-subproducto/:cava')
  cavaSubproducto(
    @CurrentUser() user: AuthContext,
    @Param('cava') cava: string,
    @Query('date') date?: string,
  ) {
    return this.service.cavaSubproducto(user, cava, date);
  }
}
