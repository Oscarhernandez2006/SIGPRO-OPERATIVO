import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const mayus = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class CreateBodegaDto {
  @Transform(mayus)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nombre!: string;

  /** Código elegido por el usuario (obligatorio). */
  @Type(() => Number)
  @IsInt({ message: 'El código de la bodega es obligatorio.' })
  @Min(1)
  @Max(999999)
  code!: number;
}

export class UpdateBodegaDto {
  @IsOptional()
  @Transform(mayus)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  nombre?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
