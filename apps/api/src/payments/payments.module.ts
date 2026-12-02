import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import {
  PaymentsController,
  SalesCollectController,
  SellerTodayController,
} from './payments.controller.js';
import { PaymentsService } from './payments.service.js';

@Module({
  imports: [ConfigModule],
  controllers: [SalesCollectController, PaymentsController, SellerTodayController],
  providers: [PaymentsService],
  exports: [PaymentsService],
})
export class PaymentsModule {}
