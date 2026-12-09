import { IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_ESTACION_CODIGO } from '../../common/codigo-barras';

export class EquipoDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  equipo!: string;
}

/** Datos que el equipo manda de sí mismo (IP, MAC, SO, versión de la app…). */
export class ReporteEquipoDto extends EquipoDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  mac?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  ip?: string;

  @IsOptional()
  @IsObject()
  info?: Record<string, unknown>;
}

export class AsignarNumeroEstacionDto extends ReporteEquipoDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_ESTACION_CODIGO)
  numero!: number;

  /** Usuario que autorizó la asignación (nombre · cédula). */
  @IsOptional()
  @IsString()
  @MaxLength(150)
  asignadoPor?: string;
}
