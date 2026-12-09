import { ConditioningProceso, DispatchOrderStatus } from '@prisma/client';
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

export class CreateConditioningOrderDto {
  @IsUUID()
  clienteId!: string;

  @IsUUID()
  transferOrderId!: string;

  @IsDateString()
  registrationDate!: string;

  @IsDateString()
  processDate!: string;

  // Proceso de la orden: inyectado (mismos productos con más peso) o porcionado.
  @IsEnum(ConditioningProceso)
  proceso!: ConditioningProceso;

  @IsOptional()
  @IsEnum(DispatchOrderStatus)
  status?: DispatchOrderStatus;
}

const texto = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class CrearEtiquetaAcondDto {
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
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class QueryEtiquetasAcondDto {
  @IsOptional()
  @IsUUID()
  productId?: string;
}

export class EstadoRotuladoAcondDto {
  @IsUUID()
  productId!: string;

  /** Estación que consulta: se le devuelve su propia canastilla abierta. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class CerrarCanastillaAcondDto {
  /** Estación que cierra: solo la dueña de la canastilla puede cerrarla. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  estacion?: string;
}

export class BuscarEtiquetaAcondDto {
  @IsString()
  @MaxLength(40)
  codigo!: string;
}

export class QueryConditioningOrderDto {
  @IsOptional()
  @IsEnum(DispatchOrderStatus)
  status?: DispatchOrderStatus;

  /**
   * Solo las órdenes listas para Rotulado Acondicionamiento: su orden de traslado ya está
   * cerrada (facturado). El administrativo puede abrir la OC junto con la OT; mientras la OT
   * siga recibiendo postas, la OC no debe salir en la estación.
   */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  paraRotulado?: boolean;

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
