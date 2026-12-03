import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { PurchasesController, SupplierPurchaseSeriesController } from './purchases.controller.js';
import { PurchasesService } from './purchases.service.js';

@Module({
  imports: [ConfigModule],
  controllers: [PurchasesController, SupplierPurchaseSeriesController],
  providers: [PurchasesService],
  exports: [PurchasesService],
})
export class PurchasesModule {}
