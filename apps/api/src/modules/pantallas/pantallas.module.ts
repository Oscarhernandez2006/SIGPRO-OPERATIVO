import { Module } from '@nestjs/common';
import { PantallasGateway } from './pantallas.gateway';

@Module({
  providers: [PantallasGateway],
})
export class PantallasModule {}
