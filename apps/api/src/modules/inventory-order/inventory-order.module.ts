import { Module } from '@nestjs/common';
import { InventoryOrderController } from './inventory-order.controller';
import { InventoryOrderService } from './inventory-order.service';

@Module({
  controllers: [InventoryOrderController],
  providers: [InventoryOrderService],
})
export class InventoryOrderModule {}
