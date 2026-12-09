import { Body, Controller, Delete, Get, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AsignarNumeroEstacionDto, EquipoDto, ReporteEquipoDto } from './estacion.dto';
import { EstacionService } from './estacion.service';

/** Sin guard: Parámetros estación se abre desde la pantalla de ingreso, antes de tener sesión. */
@Controller('estaciones')
export class EstacionController {
  constructor(private readonly service: EstacionService) {}

  @Get()
  estado(@Query('equipo') equipo?: string) {
    return this.service.estado(equipo);
  }

  /** Única ruta con sesión: entrega la clave del servidor y la contraseña de soporte remoto. */
  @UseGuards(JwtAuthGuard)
  @Get('rustdesk')
  rustdesk() {
    return this.service.rustdeskConfig();
  }

  @Put('numero')
  asignar(@Body() dto: AsignarNumeroEstacionDto) {
    return this.service.asignar(dto);
  }

  @Post('reporte')
  reportar(@Body() dto: ReporteEquipoDto) {
    return this.service.reportar(dto);
  }

  @Delete('numero')
  quitar(@Body() dto: EquipoDto) {
    return this.service.quitar(dto.equipo);
  }
}
