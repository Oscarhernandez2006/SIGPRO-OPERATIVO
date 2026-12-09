import { CanalAnimalTipo, CanalPiezaTipo } from '@prisma/client';
import { IsEnum, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength } from 'class-validator';

export class EditarPiezaDto {
  /** Media canal: CIZQ ↔ CDER (si la otra mitad ya está pesada, se intercambian). */
  @IsOptional()
  @IsEnum(CanalPiezaTipo)
  pieza?: CanalPiezaTipo;

  /** Tipo del animal (vaca, toro…): aplica a todas sus piezas. */
  @IsOptional()
  @IsEnum(CanalAnimalTipo)
  tipo?: CanalAnimalTipo;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(9999)
  pesoKg?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  destino?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observaciones?: string;
}
