import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { PaymentReceiptsModule } from '../payment-receipts/payment-receipts.module.js';
import { PurchasesController, SupplierPurchaseSeriesController } from './purchases.controller.js';
import { PurchasesService } from './purchases.service.js';

@Module({
  imports: [ConfigModule, PaymentReceiptsModule],
  controllers: [PurchasesController, SupplierPurchaseSeriesController],
  providers: [PurchasesService],
  exports: [PurchasesService],
})
export class PurchasesModule {}
