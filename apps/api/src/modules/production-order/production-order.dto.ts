import { DispatchOrderStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CODIGO_BARRAS_RE } from '../../common/codigo-barras';

export class CreateProductionOrderDto {
  @IsUUID()
  clienteId!: string;

  @IsUUID()
  dispatchOrderId!: string;

  @IsDateString()
  registrationDate!: string;

  @IsDateString()
  processDate!: string;

  @IsOptional()
  @IsEnum(DispatchOrderStatus)
  status?: DispatchOrderStatus;
}

export class ReservarEtiquetaDto {
  @IsUUID()
  productId!: string;

  @IsUUID()
  tiendaId!: string;

  @IsOptional()
  @IsBoolean()
  sobrante?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999)
  taraKg?: number;

  /** Nombre de la estación que rotula; su número (DBOVINO3 → 3) va dentro del código de barras. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class EstadoRotuladoDto {
  @IsUUID()
  productId!: string;

  /** Estación que consulta: se le devuelve su propia canastilla abierta. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class PresenciaRotuladoDto {
  @IsUUID()
  productId!: string;

  @IsString()
  @MaxLength(80)
  estacionId!: string;

  @IsString()
  @MaxLength(80)
  estacion!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  usuario?: string;
}

export class CerrarCanastillaDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999)
  taraKg?: number;

  /** Estación que cierra: solo la dueña de la canastilla puede cerrarla. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class CerrarOrdenDto {
  /** PIN de cualquier usuario activo con rol supervisor. */
  @IsString()
  @Matches(/^\d{4,12}$/, { message: 'El PIN debe tener entre 4 y 12 dígitos.' })
  pin!: string;
}

export class RegistrarReimpresionDto {
  /** Código de barras de la pieza o canastilla reimpresa. */
  @IsString()
  @MaxLength(60)
  codigo!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

const texto = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class GuardarEtiquetaDto {
  @IsUUID()
  productId!: string;

  @IsUUID()
  tiendaId!: string;

  @IsOptional()
  @IsUUID()
  bodegaId?: string;

  /** RETOMA: la etiqueta va a la bodega de retoma de Agropecuaria (17), no a la del cliente. */
  @IsOptional()
  @IsBoolean()
  retoma?: boolean;

  // Estación × 10000 + consecutivo de la estación (estación 3, pieza 7 → 30007).
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(999999)
  pieza!: number;

  /** Código de barras entregado por `etiquetas/reservar` (OP{orden}{estación}{pesada}; los anteriores, 8 dígitos). */
  @IsString()
  @Matches(CODIGO_BARRAS_RE, { message: 'Código de barras no válido.' })
  codigo!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999)
  taraKg!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999999)
  brutoKg!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999999)
  netoKg!: number;

  @IsIn(['A GRANEL', 'AL VACIO'])
  empaque!: string;

  @IsIn(['refrigerado', 'congelado'])
  conservacion!: string;

  @IsString()
  @MaxLength(40)
  temperatura!: string;

  @IsDateString()
  fechaSacrificio!: string;

  @IsDateString()
  fechaEmpaque!: string;

  @IsOptional()
  @IsDateString()
  fechaVencimiento?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{0,30}$/, { message: 'La referencia solo admite números.' })
  ref?: string;

  @IsOptional()
  @Transform(texto)
  @IsString()
  @MaxLength(120)
  procesadoPara?: string;

  @IsBoolean()
  impresa!: boolean;

  @IsOptional()
  @IsBoolean()
  sobrante?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class QueryEtiquetasDto {
  @IsUUID()
  productId!: string;
}

export class AsignarTiendaDto {
  @IsUUID()
  tiendaId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9999)
  cantidad!: number;
}

export class QueryProductionOrderDto {
  @IsOptional()
  @IsEnum(DispatchOrderStatus)
  status?: DispatchOrderStatus;

  /** Fecha de proceso (YYYY-MM-DD). */
  @IsOptional()
  @IsDateString()
  fecha?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}
