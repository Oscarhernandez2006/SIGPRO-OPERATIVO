import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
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

/** O.I. por O.P. (productionOrderId) o por bodega (bodegaId): exactamente uno de los dos. */
export class CreateInventoryOrderDto {
  @IsOptional()
  @IsUUID()
  productionOrderId?: string;

  @IsOptional()
  @IsUUID()
  bodegaId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha de proceso debe tener el formato AAAA-MM-DD.' })
  processDate?: string;

  @IsOptional()
  @IsIn(['activo', 'inactivo'])
  status?: 'activo' | 'inactivo';
}

export class QueryBodegasDto {
  @IsOptional()
  @IsUUID()
  clienteId?: string;
}

export class QueryInventoryOrderDto {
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

export class QueryOrdenesProduccionDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}

export class PuntearDto {
  @IsString()
  @Matches(CODIGO_BARRAS_RE, { message: 'Código de barras no válido.' })
  codigo!: string;
}

export class PinSupervisorDto {
  @IsString()
  @Matches(/^\d{4,12}$/, { message: 'PIN no válido.' })
  pin!: string;
}

export class AnularInventoryOrderDto extends PinSupervisorDto {
  @IsString()
  @MinLength(5, { message: 'Escribe el motivo de la anulación (mínimo 5 caracteres).' })
  @MaxLength(300)
  motivo!: string;
}
