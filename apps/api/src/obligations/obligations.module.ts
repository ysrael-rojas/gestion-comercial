import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { PaymentReceiptsModule } from '../payment-receipts/payment-receipts.module.js';
import { ObligationsController } from './obligations.controller.js';
import { ObligationsService } from './obligations.service.js';

@Module({
  imports: [ConfigModule, PaymentReceiptsModule],
  controllers: [ObligationsController],
  providers: [ObligationsService],
  exports: [ObligationsService],
})
export class ObligationsModule {}
