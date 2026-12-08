import { parseMemberRole } from '@gestion-comercial/auth';
import type { CompleteSetupResponse, SetupStatusResponse } from '@gestion-comercial/contract';
import {
  accounts,
  member,
  type OrganizationTx,
  organizations,
  paymentMethodConfigs,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import { isValidRuc } from '@gestion-comercial/domain';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull, ne } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ConfigAuditLogService } from '../config/config.audit-log.service.js';
import { PaymentMethodsConfigService } from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';

interface ComputedSetupState {
  status: SetupStatusResponse;
  orgUpdatedAt: Date | null;
}

@Injectable()
export class SetupService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
  ) {}

  async getStatus(tenant: TenantContext): Promise<SetupStatusResponse> {
    const computed = await withOrganization(this.database.db, tenant.organizationId, (tx) =>
      this.computeStatus(tx, tenant),
    );
    return computed.status;
  }

  async completeSetup(tenant: TenantContext): Promise<CompleteSetupResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const computed = await this.computeStatus(tx, tenant);
      if (computed.status.isSetupComplete) {
        return {
          isSetupComplete: true,
          completedAt: (computed.orgUpdatedAt ?? new Date()).toISOString(),
        };
      }

      if (!computed.status.canComplete) {
        throw new BadRequestException(computed.status.missingRequirements.join(' '));
      }

      const now = new Date();
      await tx
        .update(organizations)
        .set({
          isSetupComplete: true,
          updatedAt: now,
          updatedBy: tenant.userId,
        })
        .where(eq(organizations.id, tenant.organizationId));

      await this.auditLog.record(tx, {
        organizationId: tenant.organizationId,
        entityType: 'setup',
        entityId: tenant.organizationId,
        action: 'update',
        changes: {
          before: { isSetupComplete: false },
          after: { isSetupComplete: true },
        },
        reason: 'Asistente de primera vez completado',
        changedBy: tenant.userId,
      });

      return {
        isSetupComplete: true,
        completedAt: now.toISOString(),
      };
    });
  }

  private async computeStatus(
    tx: OrganizationTx,
    tenant: TenantContext,
  ): Promise<ComputedSetupState> {
    await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

    const [orgRow] = await tx
      .select({
        legalName: organizations.legalName,
        ruc: organizations.ruc,
        taxRegime: organizations.taxRegime,
        isSetupComplete: organizations.isSetupComplete,
        updatedAt: organizations.updatedAt,
      })
      .from(organizations)
      .where(eq(organizations.id, tenant.organizationId))
      .limit(1);

    if (!orgRow) {
      throw new NotFoundException('No encontramos los datos de tu empresa.');
    }

    const activeCashBoxes = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.organizationId, tenant.organizationId),
          eq(accounts.kind, 'cash_box'),
          eq(accounts.isActive, true),
        ),
      );

    const activeSeriesRows = await tx
      .select({
        id: voucherSeries.id,
        voucherType: voucherSeries.voucherType,
      })
      .from(voucherSeries)
      .where(
        and(eq(voucherSeries.organizationId, tenant.organizationId), isNull(voucherSeries.validTo)),
      );

    const enabledPaymentRows = await tx
      .select({ id: paymentMethodConfigs.id })
      .from(paymentMethodConfigs)
      .where(
        and(
          eq(paymentMethodConfigs.organizationId, tenant.organizationId),
          eq(paymentMethodConfigs.isEnabled, true),
          ne(paymentMethodConfigs.method, '013'),
        ),
      );

    const memberRows = await tx
      .select({ role: member.role })
      .from(member)
      .where(eq(member.organizationId, tenant.authOrganizationId));

    const activeMembers = memberRows
      .map((m) => parseMemberRole(m.role))
      .filter((parsed) => parsed.isActive);
    const activeMembersCount = activeMembers.length;
    const nonAdminMembersCount = activeMembers.filter((m) => m.role !== 'admin').length;

    const companyCompleted = orgRow.legalName.trim().length >= 2 && isValidRuc(orgRow.ruc);
    const cashBoxCompleted = activeCashBoxes.length > 0;
    const voucherSeriesCompleted = activeSeriesRows.length > 0;
    const paymentMethodsCompleted = enabledPaymentRows.length > 0;
    const teamCompleted = nonAdminMembersCount > 0;

    const missingRequirements: string[] = [];
    if (!companyCompleted) {
      missingRequirements.push('Completa los datos de tu empresa (razón social y RUC válido).');
    }
    if (!cashBoxCompleted) {
      missingRequirements.push('Crea al menos una caja activa en Tu caja.');
    }
    if (!voucherSeriesCompleted) {
      missingRequirements.push(
        'Configura al menos una serie de comprobantes activa en Tus comprobantes.',
      );
    }
    if (!paymentMethodsCompleted) {
      missingRequirements.push('Activa al menos una forma de pago en Cómo cobras.');
    }

    return {
      status: {
        isSetupComplete: orgRow.isSetupComplete,
        canComplete: missingRequirements.length === 0,
        missingRequirements,
        steps: {
          company: {
            completed: companyCompleted,
            legalName: orgRow.legalName,
            ruc: orgRow.ruc,
            taxRegime: orgRow.taxRegime,
          },
          cashBox: {
            completed: cashBoxCompleted,
            activeCashBoxCount: activeCashBoxes.length,
          },
          voucherSeries: {
            completed: voucherSeriesCompleted,
            activeSeriesCount: activeSeriesRows.length,
            hasBoletaSeries: activeSeriesRows.some((s) => s.voucherType === '03'),
            hasFacturaSeries: activeSeriesRows.some((s) => s.voucherType === '01'),
          },
          paymentMethods: {
            completed: paymentMethodsCompleted,
            enabledCount: enabledPaymentRows.length,
          },
          team: {
            completed: teamCompleted,
            activeMembersCount,
            nonAdminMembersCount,
          },
        },
      },
      orgUpdatedAt: orgRow.updatedAt,
    };
  }
}
