import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type OrganizationConfigResponse,
  type UpdateOrganizationConfigBody,
  UpdateOrganizationConfigBodySchema,
} from '@gestion-comercial/contract';
import { organizations, withOrganization } from '@gestion-comercial/db';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { DatabaseService } from '../db/database.service.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';
import { isPgUniqueViolation, mapOrganizationConfig } from './config.mappers.js';

@Controller('config/organization')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class OrganizationConfigController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Organization' })
  async getOrganization(@Tenant() tenant: TenantContext): Promise<OrganizationConfigResponse> {
    const row = await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [org] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId))
        .limit(1);
      return org ?? null;
    });

    if (!row) {
      throw new NotFoundException('No encontramos los datos de tu empresa.');
    }

    return mapOrganizationConfig(row);
  }

  @Patch()
  @CheckAbilities({ action: 'update', subject: 'Organization' })
  async updateOrganization(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdateOrganizationConfigBodySchema))
    body: UpdateOrganizationConfigBody,
  ): Promise<OrganizationConfigResponse> {
    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const [existing] = await tx
          .select()
          .from(organizations)
          .where(eq(organizations.id, tenant.organizationId))
          .limit(1);

        if (!existing) {
          throw new NotFoundException('No encontramos los datos de tu empresa.');
        }

        const nextValues = {
          legalName: body.legalName,
          tradeName:
            body.tradeName !== undefined ? normalizeNullable(body.tradeName) : existing.tradeName,
          ruc: body.ruc,
          taxRegime: body.taxRegime,
          establishmentCode: body.establishmentCode ?? existing.establishmentCode,
          economicActivity:
            body.economicActivity !== undefined
              ? normalizeNullable(body.economicActivity)
              : existing.economicActivity,
          address: body.address !== undefined ? normalizeNullable(body.address) : existing.address,
          phone: body.phone !== undefined ? normalizeNullable(body.phone) : existing.phone,
          email: body.email !== undefined ? normalizeNullable(body.email) : existing.email,
          logoUrl: body.logoUrl !== undefined ? normalizeNullable(body.logoUrl) : existing.logoUrl,
          defaultVoucherType: body.defaultVoucherType ?? existing.defaultVoucherType,
        };

        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};

        for (const key of Object.keys(nextValues) as Array<keyof typeof nextValues>) {
          if (existing[key] !== nextValues[key]) {
            before[key] = existing[key];
            after[key] = nextValues[key];
          }
        }

        if (Object.keys(after).length === 0) {
          return mapOrganizationConfig(existing);
        }

        const [updated] = await tx
          .update(organizations)
          .set({
            ...nextValues,
            updatedAt: new Date(),
            updatedBy: tenant.userId,
          })
          .where(eq(organizations.id, tenant.organizationId))
          .returning();

        if (!updated) {
          throw new NotFoundException('No fue posible actualizar los datos de tu empresa.');
        }

        await this.auditLog.record(tx, {
          organizationId: tenant.organizationId,
          entityType: 'organization',
          entityId: updated.id,
          action: 'update',
          changes: { before, after },
          reason: body.reason ?? 'Actualización de datos de Mi empresa',
          changedBy: tenant.userId,
        });

        return mapOrganizationConfig(updated);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Ya existe otra empresa registrada con ese número de RUC.');
      }
      throw error;
    }
  }
}

function normalizeNullable(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
