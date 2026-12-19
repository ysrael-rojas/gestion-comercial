import { Module } from '@nestjs/common';
import { DatabaseModule } from '../db/database.module.js';
import { PaymentReceiptsController } from './payment-receipts.controller.js';
import { PaymentReceiptsService } from './payment-receipts.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [PaymentReceiptsController],
  providers: [PaymentReceiptsService],
  exports: [PaymentReceiptsService],
})
export class PaymentReceiptsModule {}
