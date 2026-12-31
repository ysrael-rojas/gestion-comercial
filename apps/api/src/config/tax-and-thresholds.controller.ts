import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CreateLegalThresholdBody,
  CreateLegalThresholdBodySchema,
  type CreateTaxRateBody,
  CreateTaxRateBodySchema,
  type LegalThreshold,
  type LegalThresholdListResponse,
  type TaxRate,
  type TaxRateListResponse,
} from '@gestion-comercial/contract';
import { legalThresholds, taxRates, withOrganization } from '@gestion-comercial/db';
import { Money, parseIgvRate } from '@gestion-comercial/domain';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  UseGuards,
} from '@nestjs/common';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { DatabaseService } from '../db/database.service.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';
import { mapLegalThreshold, mapTaxRate, previousCalendarDay } from './config.mappers.js';

@Controller('config')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class TaxAndThresholdsController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
  ) {}

  @Get('tax-rates')
  @CheckAbilities({ action: 'read', subject: 'TaxRate' })
  async listTaxRates(@Tenant() tenant: TenantContext): Promise<TaxRateListResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const rows = await tx
        .select()
        .from(taxRates)
        .where(eq(taxRates.organizationId, tenant.organizationId))
        .orderBy(asc(taxRates.kind), desc(taxRates.validFrom));

      return {
        items: rows.map(mapTaxRate),
      };
    });
  }

  @Post('tax-rates')
  @CheckAbilities({ action: 'create', subject: 'TaxRate' })
  async createTaxRate(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateTaxRateBodySchema)) body: CreateTaxRateBody,
  ): Promise<TaxRate> {
    let normalizedRate: string;
    try {
      normalizedRate = parseIgvRate(body.rate).toFixed(4);
    } catch {
      throw new BadRequestException('La tasa debe estar entre 0.0000 y 0.9999.');
    }

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [active] = await tx
        .select()
        .from(taxRates)
        .where(
          and(
            eq(taxRates.organizationId, tenant.organizationId),
            eq(taxRates.kind, body.kind),
            isNull(taxRates.validTo),
          ),
        )
        .orderBy(desc(taxRates.validFrom))
        .limit(1);

      if (active) {
        if (body.validFrom <= active.validFrom) {
          throw new BadRequestException(
            `La nueva vigencia (${body.validFrom}) debe ser posterior a la vigente (${active.validFrom}).`,
          );
        }
        const closeDate = previousCalendarDay(body.validFrom);
        await tx
          .update(taxRates)
          .set({
            // biome-ignore lint/complexity/useMathMinMax: compares ISO YYYY-MM-DD date strings lexicographically, Math.max would return NaN
            validTo: closeDate < active.validFrom ? active.validFrom : closeDate,
          })
          .where(
            and(eq(taxRates.id, active.id), eq(taxRates.organizationId, tenant.organizationId)),
          );
      }

      const [created] = await tx
        .insert(taxRates)
        .values({
          organizationId: tenant.organizationId,
          kind: body.kind,
          rate: normalizedRate,
          validFrom: body.validFrom,
          validTo: null,
          legalReference: body.legalReference.trim(),
          createdBy: tenant.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create tax rate');
      }

      await this.auditLog.record(tx, {
        organizationId: tenant.organizationId,
        entityType: 'tax_rate',
        entityId: created.id,
        action: 'create',
        changes: {
          before: active ? { rate: active.rate, validFrom: active.validFrom } : null,
          after: {
            kind: created.kind,
            rate: created.rate,
            validFrom: created.validFrom,
            legalReference: created.legalReference,
          },
        },
        reason: body.legalReference.trim(),
        changedBy: tenant.userId,
      });

      return mapTaxRate(created);
    });
  }

  @Get('legal-thresholds')
  @CheckAbilities({ action: 'read', subject: 'LegalThreshold' })
  async listLegalThresholds(@Tenant() tenant: TenantContext): Promise<LegalThresholdListResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const rows = await tx
        .select()
        .from(legalThresholds)
        .where(eq(legalThresholds.organizationId, tenant.organizationId))
        .orderBy(
          asc(legalThresholds.kind),
          asc(legalThresholds.currency),
          desc(legalThresholds.validFrom),
        );

      return {
        items: rows.map(mapLegalThreshold),
      };
    });
  }

  @Post('legal-thresholds')
  @CheckAbilities({ action: 'create', subject: 'LegalThreshold' })
  async createLegalThreshold(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateLegalThresholdBodySchema)) body: CreateLegalThresholdBody,
  ): Promise<LegalThreshold> {
    let normalizedAmount: string;
    try {
      const parsedAmount = Money.fromString(body.amount);
      if (!parsedAmount.isPositive()) {
        throw new RangeError('Amount must be positive');
      }
      normalizedAmount = parsedAmount.toFixed();
    } catch {
      throw new BadRequestException('El monto del umbral legal debe ser mayor a 0.');
    }

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [active] = await tx
        .select()
        .from(legalThresholds)
        .where(
          and(
            eq(legalThresholds.organizationId, tenant.organizationId),
            eq(legalThresholds.kind, body.kind),
            eq(legalThresholds.currency, body.currency),
            isNull(legalThresholds.validTo),
          ),
        )
        .orderBy(desc(legalThresholds.validFrom))
        .limit(1);

      if (active) {
        if (body.validFrom <= active.validFrom) {
          throw new BadRequestException(
            `La nueva vigencia (${body.validFrom}) debe ser posterior a la vigente (${active.validFrom}).`,
          );
        }
        const closeDate = previousCalendarDay(body.validFrom);
        await tx
          .update(legalThresholds)
          .set({
            // biome-ignore lint/complexity/useMathMinMax: compares ISO YYYY-MM-DD date strings lexicographically, Math.max would return NaN
            validTo: closeDate < active.validFrom ? active.validFrom : closeDate,
          })
          .where(
            and(
              eq(legalThresholds.id, active.id),
              eq(legalThresholds.organizationId, tenant.organizationId),
            ),
          );
      }

      const [created] = await tx
        .insert(legalThresholds)
        .values({
          organizationId: tenant.organizationId,
          kind: body.kind,
          amount: normalizedAmount,
          currency: body.currency,
          validFrom: body.validFrom,
          validTo: null,
          legalReference: body.legalReference.trim(),
          createdBy: tenant.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create legal threshold');
      }

      await this.auditLog.record(tx, {
        organizationId: tenant.organizationId,
        entityType: 'legal_threshold',
        entityId: created.id,
        action: 'create',
        changes: {
          before: active
            ? { amount: active.amount, currency: active.currency, validFrom: active.validFrom }
            : null,
          after: {
            kind: created.kind,
            amount: created.amount,
            currency: created.currency.trim(),
            validFrom: created.validFrom,
            legalReference: created.legalReference,
          },
        },
        reason: body.legalReference.trim(),
        changedBy: tenant.userId,
      });

      return mapLegalThreshold(created);
    });
  }
}
