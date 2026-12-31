import type {
  PaymentMethodConfigItem,
  PaymentMethodsConfigResponse,
  UpdatePaymentMethodsConfigBody,
} from '@gestion-comercial/contract';
import {
  accounts,
  legalThresholds,
  type OrganizationTx,
  type PaymentMethodConfigRow,
  paymentMethodConfigs,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import {
  businessDate,
  DEFAULT_PAYMENT_METHOD_CONFIGS,
  getCompatibleAccountKinds,
  getDefaultPaymentMethodLabel,
  getEffectivePaymentMethodLabel,
  isBankingLawCompliantMethod,
  isCashPaymentMethod,
  isCreditPaymentMethod,
  type PaymentMethod,
  SUNAT_PAYMENT_METHODS,
} from '@gestion-comercial/domain';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { mapLegalThreshold } from '../config/config.mappers.js';
import { DatabaseService } from '../db/database.service.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';

interface ActiveAccountSummary {
  id: string;
  kind: 'cash_box' | 'bank' | 'wallet' | 'card';
  name: string;
  currency: string;
}

@Injectable()
export class PaymentMethodsConfigService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
  ) {}

  async getConfig(tenant: TenantContext): Promise<PaymentMethodsConfigResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      await this.ensureDefaults(tx, tenant.organizationId);
      return this.buildResponse(tx, tenant);
    });
  }

  async updateConfig(
    tenant: TenantContext,
    body: UpdatePaymentMethodsConfigBody,
  ): Promise<PaymentMethodsConfigResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      await this.ensureDefaults(tx, tenant.organizationId);

      const beforeRows = await tx
        .select()
        .from(paymentMethodConfigs)
        .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId))
        .orderBy(asc(paymentMethodConfigs.displayOrder), asc(paymentMethodConfigs.method));

      const beforeSnapshot = beforeRows.map((r) => ({
        method: r.method,
        isEnabled: r.isEnabled,
        displayOrder: r.displayOrder,
        requiresReference: r.requiresReference,
        labelOverride: r.labelOverride,
      }));

      for (const entry of body.items) {
        const normalizedLabel = entry.labelOverride?.trim() || null;
        await tx
          .update(paymentMethodConfigs)
          .set({
            isEnabled: entry.method === '013' ? false : entry.isEnabled,
            displayOrder: entry.displayOrder,
            requiresReference: entry.requiresReference,
            labelOverride: normalizedLabel,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentMethodConfigs.organizationId, tenant.organizationId),
              eq(paymentMethodConfigs.method, entry.method),
            ),
          );
      }

      const afterRows = await tx
        .select()
        .from(paymentMethodConfigs)
        .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId))
        .orderBy(asc(paymentMethodConfigs.displayOrder), asc(paymentMethodConfigs.method));

      const afterSnapshot = afterRows.map((r) => ({
        method: r.method,
        isEnabled: r.isEnabled,
        displayOrder: r.displayOrder,
        requiresReference: r.requiresReference,
        labelOverride: r.labelOverride,
      }));

      await this.auditLog.record(tx, {
        organizationId: tenant.organizationId,
        entityType: 'payment_method_configs',
        entityId: tenant.organizationId,
        action: 'update',
        changes: {
          before: beforeSnapshot,
          after: afterSnapshot,
        },
        reason: body.reason?.trim() || 'Actualización de formas de pago',
        changedBy: tenant.userId,
      });

      return this.buildResponse(tx, tenant);
    });
  }

  async ensureDefaults(tx: OrganizationTx, organizationId: string): Promise<void> {
    const existing = await tx
      .select({ method: paymentMethodConfigs.method })
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));

    const existingSet = new Set(existing.map((row) => row.method));
    const missing = DEFAULT_PAYMENT_METHOD_CONFIGS.filter((cfg) => !existingSet.has(cfg.method));

    if (missing.length > 0) {
      await tx
        .insert(paymentMethodConfigs)
        .values(
          missing.map((cfg) => ({
            organizationId,
            method: cfg.method,
            isEnabled: cfg.isEnabled,
            displayOrder: cfg.displayOrder,
            requiresReference: cfg.requiresReference,
            labelOverride: cfg.labelOverride,
          })),
        )
        .onConflictDoNothing();
    }
  }

  private async buildResponse(
    tx: OrganizationTx,
    tenant: TenantContext,
  ): Promise<PaymentMethodsConfigResponse> {
    const today = businessDate();

    const rows = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId))
      .orderBy(asc(paymentMethodConfigs.displayOrder), asc(paymentMethodConfigs.method));

    const activeThresholds = await tx
      .select()
      .from(legalThresholds)
      .where(
        and(
          eq(legalThresholds.organizationId, tenant.organizationId),
          lte(legalThresholds.validFrom, today),
          or(isNull(legalThresholds.validTo), gte(legalThresholds.validTo, today)),
        ),
      )
      .orderBy(desc(legalThresholds.validFrom));

    const bankingLawPen =
      activeThresholds.find((t) => t.kind === 'banking_law' && t.currency.trim() === 'PEN') ?? null;
    const bankingLawUsd =
      activeThresholds.find((t) => t.kind === 'banking_law' && t.currency.trim() === 'USD') ?? null;
    const unidentifiedBoletaPen =
      activeThresholds.find(
        (t) => t.kind === 'unidentified_boleta' && t.currency.trim() === 'PEN',
      ) ?? null;

    const activeAccounts = await tx
      .select({
        id: accounts.id,
        kind: accounts.kind,
        name: accounts.name,
        currency: accounts.currency,
      })
      .from(accounts)
      .where(and(eq(accounts.organizationId, tenant.organizationId), eq(accounts.isActive, true)))
      .orderBy(asc(accounts.name));

    const activeAutoSeries = await tx
      .select({
        voucherType: voucherSeries.voucherType,
      })
      .from(voucherSeries)
      .where(
        and(
          eq(voucherSeries.organizationId, tenant.organizationId),
          isNull(voucherSeries.validTo),
          eq(voucherSeries.numberingMode, 'auto'),
        ),
      );

    const penAccounts = activeAccounts.filter((acc) => acc.currency.trim() === 'PEN');

    return {
      items: rows.map((row) => mapPaymentMethodConfigRow(row, penAccounts)),
      thresholds: {
        bankingLawPen: bankingLawPen ? mapLegalThreshold(bankingLawPen) : null,
        bankingLawUsd: bankingLawUsd ? mapLegalThreshold(bankingLawUsd) : null,
        unidentifiedBoletaPen: unidentifiedBoletaPen
          ? mapLegalThreshold(unidentifiedBoletaPen)
          : null,
      },
      setupStatus: {
        hasActiveCashBox: penAccounts.some((acc) => acc.kind === 'cash_box'),
        hasActiveBoletaSeries: activeAutoSeries.some((s) => s.voucherType === '03'),
        hasActiveFacturaSeries: activeAutoSeries.some((s) => s.voucherType === '01'),
      },
      canEdit: tenant.ability.can('update', 'PaymentMethodConfig'),
    };
  }
}

export function pickCompatibleAccount<T extends { id: string; kind: string; name: string }>(
  method: PaymentMethod,
  candidates: ReadonlyArray<T>,
): T | null {
  const allowedKinds = getCompatibleAccountKinds(method);
  if (allowedKinds.length === 0) return null;

  for (const kind of allowedKinds) {
    const byKind = candidates.filter((acc) => acc.kind === kind);
    if (byKind.length === 0) continue;

    if (method === 'yape' || method === 'plin') {
      const exactName = byKind.find((acc) => acc.name.toLowerCase().includes(method));
      if (exactName) return exactName;
    }

    if (byKind[0]) {
      return byKind[0];
    }
  }

  return null;
}

function mapPaymentMethodConfigRow(
  row: PaymentMethodConfigRow,
  activePenAccounts: ReadonlyArray<ActiveAccountSummary>,
): PaymentMethodConfigItem {
  const compatible = pickCompatibleAccount(row.method, activePenAccounts);
  const meta = SUNAT_PAYMENT_METHODS[row.method];

  return {
    id: row.id,
    method: row.method,
    defaultLabel: getDefaultPaymentMethodLabel(row.method),
    effectiveLabel: getEffectivePaymentMethodLabel(row.method, row.labelOverride),
    isEnabled: meta.isCreditDeferred ? false : row.isEnabled,
    displayOrder: row.displayOrder,
    requiresReference: row.requiresReference,
    labelOverride: row.labelOverride ?? null,
    isCash: isCashPaymentMethod(row.method),
    isBankingLawCompliant: isBankingLawCompliantMethod(row.method),
    isCreditDeferred: isCreditPaymentMethod(row.method),
    hasCompatibleAccount: compatible !== null,
    compatibleAccountName: compatible?.name ?? null,
  };
}
