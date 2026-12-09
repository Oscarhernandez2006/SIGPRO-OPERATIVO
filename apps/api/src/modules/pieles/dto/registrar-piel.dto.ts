import { IsNumber, IsPositive, IsUUID, Max } from 'class-validator';

export class EditarPielDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(99.99, { message: 'El peso de la piel debe ser menor a 100 kg' })
  pesoKg!: number;
}

export class RegistrarPielDto {
  @IsUUID()
  eventoId!: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(99.99, { message: 'El peso de la piel debe ser menor a 100 kg' })
  pesoKg!: number;
}
