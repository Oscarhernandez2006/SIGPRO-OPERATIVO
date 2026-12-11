import { ConditioningProceso, DispatchOrderStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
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
  MinLength,
} from 'class-validator';
import { CODIGO_BARRAS_RE } from '../../common/codigo-barras';

// Código de barras de pieza o canastilla (Rotulado o Acondicionamiento).
const CODIGO = CODIGO_BARRAS_RE;

export class BuscarEtiquetaTrasladoDto {
  @IsString()
  @Matches(CODIGO, { message: 'Código de barras no válido.' })
  codigo!: string;

  /** PIN de supervisor para registrar una etiqueta que no está en el picking de la orden. */
  @IsOptional()
  @Matches(/^\d{4,12}$/, { message: 'PIN no válido.' })
  pin?: string;
}

export class RegistrarTrasladoDto {
  @IsString()
  @Matches(CODIGO, { message: 'Código de barras no válido.' })
  codigo!: string;

  @IsOptional()
  @Matches(/^\d{4,12}$/, { message: 'PIN no válido.' })
  pin?: string;

  /** Traslado Inyectado no pesa: el producto se traslada con el neto de su etiqueta (se ignora). */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(999999)
  pesoKg?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(999)
  taraKg?: number;
}

export class CreateTransferOrderDto {
  @IsUUID()
  clienteId!: string;

  @IsDateString()
  registrationDate!: string;

  @IsDateString()
  processDate!: string;

  /** Tipo de acondicionamiento: define si la OT sale en Traslado Porcionado o Traslado Inyectado. */
  @IsOptional()
  @IsEnum(ConditioningProceso)
  proceso?: ConditioningProceso;

  @IsOptional()
  @IsEnum(DispatchOrderStatus)
  status?: DispatchOrderStatus;
}

export class QueryTransferOrderDto {
  @IsOptional()
  @IsEnum(DispatchOrderStatus)
  status?: DispatchOrderStatus;

  /** Módulo de la estación: Traslado Porcionado o Traslado Inyectado. */
  @IsOptional()
  @IsEnum(ConditioningProceso)
  proceso?: ConditioningProceso;

  /** Gestor de órdenes: estado de negocio (anulada = borrada con motivo). */
  @IsOptional()
  @IsIn(['activo', 'inactivo', 'facturado', 'anulada'])
  estado?: 'activo' | 'inactivo' | 'facturado' | 'anulada';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;

  @IsOptional()
  @IsDateString()
  desde?: string;

  @IsOptional()
  @IsDateString()
  hasta?: string;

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

export class UpdateTransferOrderDto {
  @IsOptional()
  @IsUUID()
  clienteId?: string;

  @IsOptional()
  @IsDateString()
  processDate?: string;

  @IsOptional()
  @IsIn([DispatchOrderStatus.activo, DispatchOrderStatus.inactivo])
  status?: DispatchOrderStatus;
}

export class PinSupervisorDto {
  @IsString()
  @Matches(/^\d{4,12}$/, { message: 'PIN no válido.' })
  pin!: string;
}

/** PIN de supervisor para cerrar con pre-órdenes sin alistar al 100 %. */
export class CerrarTransferOrderDto {
  @IsOptional()
  @Matches(/^\d{4,12}$/, { message: 'PIN no válido.' })
  pin?: string;
}

export class AnularTransferOrderDto extends PinSupervisorDto {
  @IsString()
  @MinLength(5, { message: 'Escribe el motivo de la anulación (mínimo 5 caracteres).' })
  @MaxLength(300)
  motivo!: string;
}
