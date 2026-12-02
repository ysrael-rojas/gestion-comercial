import { Module } from '@nestjs/common';
import { AuditLogController } from './audit-log.controller.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';
import { OrganizationConfigController } from './organization-config.controller.js';
import { PaymentMethodsController } from './payment-methods.controller.js';
import { PaymentMethodsConfigService } from './payment-methods.service.js';
import { TaxAndThresholdsController } from './tax-and-thresholds.controller.js';
import { VoucherSeriesController } from './voucher-series.controller.js';

@Module({
  controllers: [
    OrganizationConfigController,
    VoucherSeriesController,
    TaxAndThresholdsController,
    AuditLogController,
    PaymentMethodsController,
  ],
  providers: [ConfigAuditLogService, PaymentMethodsConfigService],
  exports: [ConfigAuditLogService, PaymentMethodsConfigService],
})
export class ConfigModule {}
