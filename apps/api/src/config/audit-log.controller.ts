import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type ConfigAuditLogItem,
  type ListAuditLogQuery,
  ListAuditLogQuerySchema,
  type ListAuditLogResponse,
  type RevertAuditLogBody,
  RevertAuditLogBodySchema,
} from '@gestion-comercial/contract';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';

@Controller('config/audit-log')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class AuditLogController {
  constructor(@Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'ConfigAuditLog' })
  async listAuditLog(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListAuditLogQuerySchema)) query: ListAuditLogQuery,
  ): Promise<ListAuditLogResponse> {
    return this.auditLog.list(tenant.organizationId, query);
  }

  @Post(':id/revert')
  @HttpCode(200)
  @CheckAbilities({ action: 'update', subject: 'ConfigAuditLog' })
  async revertAuditLog(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(RevertAuditLogBodySchema.optional())) body?: RevertAuditLogBody,
  ): Promise<ConfigAuditLogItem> {
    return this.auditLog.revert(tenant.organizationId, id, tenant.userId, body?.reason);
  }
}
