import { Module } from '@nestjs/common';
import { AuditLogController } from './audit-log.controller.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';
import { OrganizationConfigController } from './organization-config.controller.js';
import { PaymentMethodsController } from './payment-methods.controller.js';
import { PaymentMethodsConfigService } from './payment-methods.service.js';
import { TaxAndThresholdsController } from './tax-and-thresholds.controller.js';
import { UsersConfigController } from './users.controller.js';
import { UsersConfigService } from './users.service.js';
import { VoucherSeriesController } from './voucher-series.controller.js';

@Module({
  controllers: [
    OrganizationConfigController,
    VoucherSeriesController,
    TaxAndThresholdsController,
    AuditLogController,
    PaymentMethodsController,
    UsersConfigController,
  ],
  providers: [ConfigAuditLogService, PaymentMethodsConfigService, UsersConfigService],
  exports: [ConfigAuditLogService, PaymentMethodsConfigService, UsersConfigService],
})
export class ConfigModule {}
