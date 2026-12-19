import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { PaymentReceiptsModule } from '../payment-receipts/payment-receipts.module.js';
import { PaymentsController, SellerTodayController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [ConfigModule, PaymentReceiptsModule],
  controllers: [PaymentsController, SellerTodayController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
