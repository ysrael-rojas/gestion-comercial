import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { ObligationsController, SalesCreditController } from './obligations.controller.js';
import { ObligationsService } from './obligations.service.js';

@Module({
  imports: [ConfigModule],
  controllers: [SalesCreditController, ObligationsController],
  providers: [ObligationsService],
  exports: [ObligationsService],
})
export class ObligationsModule {}
