import { Module } from '@nestjs/common';
import { AuditLogController } from './audit-log.controller.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';
import { OrganizationConfigController } from './organization-config.controller.js';
import { TaxAndThresholdsController } from './tax-and-thresholds.controller.js';
import { VoucherSeriesController } from './voucher-series.controller.js';

@Module({
  controllers: [
    OrganizationConfigController,
    VoucherSeriesController,
    TaxAndThresholdsController,
    AuditLogController,
  ],
  providers: [ConfigAuditLogService],
  exports: [ConfigAuditLogService],
})
export class ConfigModule {}
