import type { GetReportQuery, ReportDataResponse, ReportType } from '@gestion-comercial/contract';
import { organizations, withOrganization } from '@gestion-comercial/db';
import { businessDate, resolveReportDateRange } from '@gestion-comercial/domain';
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { DatabaseService } from '../db/database.service.js';
import { buildAgingReport } from './builders/aging-reports.builder.js';
import { buildCashFlowReport, buildCashTodayReport } from './builders/cash-reports.builder.js';
import {
  buildIncomeStatementReport,
  buildPurchasesPeriodReport,
  buildSalesPeriodReport,
} from './builders/period-reports.builder.js';
import { buildIgvMonthlyReport, buildRentAdvanceReport } from './builders/tax-reports.builder.js';
import { REPORT_METADATA } from './reports-labels.js';

@Injectable()
export class ReportsQueryService {
  constructor(@Inject(DatabaseService) private readonly db: DatabaseService) {}

  async getReport(
    tenant: TenantContext,
    reportType: ReportType,
    query: GetReportQuery,
  ): Promise<ReportDataResponse> {
    if (tenant.role === 'cashier' && reportType !== 'cash-today') {
      throw new ForbiddenException('Tu perfil solo permite consultar el reporte de Caja de hoy.');
    }
    return this.buildReport(tenant.organizationId, reportType, query);
  }

  async buildReport(
    organizationId: string,
    reportType: ReportType,
    query: GetReportQuery,
  ): Promise<ReportDataResponse> {
    const now = new Date();
    const today = businessDate(now);
    const defaultPreset = reportType === 'cash-today' ? 'today' : 'this_month';

    let range: ReturnType<typeof resolveReportDateRange>;
    try {
      range = resolveReportDateRange({
        preset: query.preset ?? (query.from || query.to ? 'custom' : defaultPreset),
        from: query.from,
        to: query.to,
        referenceDate: today,
      });
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'El rango de fechas del reporte no es válido.',
      );
    }

    const meta = REPORT_METADATA[reportType];

    return withOrganization(this.db.db, organizationId, async (tx) => {
      const [org] = await tx
        .select({
          legalName: organizations.legalName,
          tradeName: organizations.tradeName,
          ruc: organizations.ruc,
          taxRegime: organizations.taxRegime,
        })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);

      const baseHeader = {
        title: meta.title,
        subtitle: meta.subtitle,
        recommendedFormat: meta.recommendedFormat,
        organizationName: org?.tradeName?.trim() || org?.legalName || 'Mi empresa',
        organizationRuc: org?.ruc ?? '00000000000',
        generatedAt: now.toISOString(),
        preset: range.preset,
        from: range.from,
        to: range.to,
      };

      switch (reportType) {
        case 'cash-today':
          return buildCashTodayReport(tx, organizationId, baseHeader);
        case 'cash-flow':
          return buildCashFlowReport(tx, organizationId, baseHeader);
        case 'receivables-aging':
          return buildAgingReport(tx, organizationId, 'receivables-aging', today, baseHeader);
        case 'payables-aging':
          return buildAgingReport(tx, organizationId, 'payables-aging', today, baseHeader);
        case 'sales-period':
          return buildSalesPeriodReport(tx, organizationId, baseHeader);
        case 'purchases-period':
          return buildPurchasesPeriodReport(tx, organizationId, baseHeader);
        case 'igv-monthly':
          return buildIgvMonthlyReport(tx, organizationId, baseHeader);
        case 'rent-advance':
          return buildRentAdvanceReport(
            tx,
            organizationId,
            org?.taxRegime ?? 'mype_tributario',
            baseHeader,
          );
        case 'income-statement':
          return buildIncomeStatementReport(tx, organizationId, baseHeader);
      }
    });
  }
}
