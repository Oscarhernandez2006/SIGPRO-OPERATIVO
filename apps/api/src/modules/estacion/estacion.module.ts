import { Module } from '@nestjs/common';
import { EstacionController } from './estacion.controller';
import { EstacionService } from './estacion.service';

@Module({
  controllers: [EstacionController],
  providers: [EstacionService],
  exports: [EstacionService],
})
export class EstacionModule {}
