import type {
  CashFlowReport,
  CashTodayReport,
  GetReportQuery,
  IgvMonthlyReport,
  IncomeStatementReport,
  PayablesAgingReport,
  PurchasesPeriodReport,
  ReceivablesAgingReport,
  RentAdvanceReport,
  ReportDataResponse,
  ReportType,
  SalesPeriodReport,
} from '@gestion-comercial/contract';
import {
  accounts,
  cashSessions,
  counterparties,
  ledgerEntries,
  legalThresholds,
  organizations,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  sales,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import {
  type AccountKind,
  type AgingBucket,
  businessDate,
  type CounterpartyDocumentType,
  type Currency,
  calculateAgingSummary,
  calculateMonthlyIgv,
  calculateRmtRentAdvance,
  calculateSimplifiedIncomeStatement,
  classifyAgingBucket,
  convertToPenStrict,
  type DocumentStatus,
  diffCalendarDays,
  type LedgerDirection,
  type LedgerSourceType,
  type LegalThresholdRuleInput,
  Money,
  RMT_REDUCED_RATE_UIT_LIMIT,
  resolveActiveUit,
  resolveReportDateRange,
  type VoucherType,
} from '@gestion-comercial/domain';
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, or } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { DatabaseService } from '../db/database.service.js';
import {
  ACCOUNT_KIND_LABELS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  formatDocumentDisplay,
  LEDGER_DIRECTION_LABELS,
  LEDGER_SOURCE_LABELS,
  REPORT_METADATA,
  sanitizeHumanNote,
  TAX_REGIME_LABELS,
} from './reports-labels.js';

function toPenAmount(amount: Money, currency: string, exchangeRate: string | null): Money {
  return convertToPenStrict(amount, currency, exchangeRate);
}

function getEffectiveMethodLabel(method: string, overrideMap: Map<string, string | null>): string {
  const override = overrideMap.get(method);
  if (override && override.trim().length > 0) {
    return override.trim();
  }
  switch (method) {
    case '008':
      return 'Efectivo';
    case 'yape':
      return 'Yape';
    case 'plin':
      return 'Plin';
    case '005':
      return 'Tarjeta';
    case '006':
      return 'Tarjeta de crédito';
    case '003':
      return 'Transferencia';
    case '001':
      return 'Depósito en cuenta';
    case '007':
      return 'Cheque no negociable';
    case '009':
      return 'Efectivo';
    case '013':
      return 'Fiado';
    default:
      return 'Otro medio';
  }
}

function limaDayStartUtc(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000-05:00`);
}

function limaDayEndUtc(isoDate: string): Date {
  return new Date(`${isoDate}T23:59:59.999-05:00`);
}

function documentSign(voucherType: VoucherType): 1 | -1 {
  return voucherType === '07' ? -1 : 1;
}

function signedMoney(amount: Money, sign: 1 | -1): Money {
  return sign === -1 ? amount.negate() : amount;
}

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

      const organizationName = org?.tradeName?.trim() || org?.legalName || 'Mi empresa';
      const organizationRuc = org?.ruc ?? '00000000000';
      const baseHeader = {
        title: meta.title,
        subtitle: meta.subtitle,
        recommendedFormat: meta.recommendedFormat,
        organizationName,
        organizationRuc,
        generatedAt: now.toISOString(),
        preset: range.preset,
        from: range.from,
        to: range.to,
      };

      switch (reportType) {
        case 'cash-today':
          return this.buildCashToday(tx, organizationId, baseHeader);
        case 'cash-flow':
          return this.buildCashFlow(tx, organizationId, baseHeader);
        case 'receivables-aging':
          return this.buildAgingReport(tx, organizationId, 'receivables-aging', today, baseHeader);
        case 'payables-aging':
          return this.buildAgingReport(tx, organizationId, 'payables-aging', today, baseHeader);
        case 'sales-period':
          return this.buildSalesPeriod(tx, organizationId, baseHeader);
        case 'purchases-period':
          return this.buildPurchasesPeriod(tx, organizationId, baseHeader);
        case 'igv-monthly':
          return this.buildIgvMonthly(tx, organizationId, baseHeader);
        case 'rent-advance':
          return this.buildRentAdvance(
            tx,
            organizationId,
            org?.taxRegime ?? 'mype_tributario',
            baseHeader,
          );
        case 'income-statement':
          return this.buildIncomeStatement(tx, organizationId, baseHeader);
      }
    });
  }

  private async buildCashToday(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    header: Omit<
      CashTodayReport,
      | 'reportType'
      | 'hasData'
      | 'currency'
      | 'totalInPen'
      | 'totalOutPen'
      | 'netChangePen'
      | 'closingBalancePen'
      | 'totalInUsd'
      | 'totalOutUsd'
      | 'netChangeUsd'
      | 'closingBalanceUsd'
      | 'hasUsdActivity'
      | 'sessions'
      | 'movements'
    >,
  ): Promise<CashTodayReport> {
    const cashAccounts = await tx
      .select({
        id: accounts.id,
        name: accounts.name,
        currency: accounts.currency,
        openingBalance: accounts.openingBalance,
      })
      .from(accounts)
      .where(and(eq(accounts.organizationId, organizationId), eq(accounts.kind, 'cash_box')))
      .orderBy(asc(accounts.name));

    const cashAccountIds = cashAccounts.map((a) => a.id);
    const accountNameMap = new Map(cashAccounts.map((a) => [a.id, a.name]));
    const accountCurrencyMap = new Map<string, Currency>(
      cashAccounts.map((a) => [a.id, a.currency.trim() === 'USD' ? 'USD' : 'PEN']),
    );

    if (cashAccountIds.length === 0) {
      return {
        ...header,
        reportType: 'cash-today',
        hasData: false,
        currency: 'PEN',
        totalInPen: '0.00',
        totalOutPen: '0.00',
        netChangePen: '0.00',
        closingBalancePen: null,
        totalInUsd: '0.00',
        totalOutUsd: '0.00',
        netChangeUsd: '0.00',
        closingBalanceUsd: null,
        hasUsdActivity: false,
        sessions: [],
        movements: [],
      };
    }

    const fromUtc = limaDayStartUtc(header.from);
    const toUtc = limaDayEndUtc(header.to);

    const sessionRows = await tx
      .select({
        id: cashSessions.id,
        accountId: cashSessions.accountId,
        status: cashSessions.status,
        openedAt: cashSessions.openedAt,
        openedBy: cashSessions.openedBy,
        openingAmount: cashSessions.openingAmount,
        closedAt: cashSessions.closedAt,
        closedBy: cashSessions.closedBy,
        expectedAmount: cashSessions.expectedAmount,
        countedAmount: cashSessions.countedAmount,
        differenceAmount: cashSessions.differenceAmount,
        closingNote: cashSessions.closingNote,
      })
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.organizationId, organizationId),
          inArray(cashSessions.accountId, cashAccountIds),
          lte(cashSessions.openedAt, toUtc),
          or(eq(cashSessions.status, 'open'), gte(cashSessions.closedAt, fromUtc)),
        ),
      )
      .orderBy(desc(cashSessions.openedAt));

    const periodEntries = await tx
      .select({
        id: ledgerEntries.id,
        accountId: ledgerEntries.accountId,
        direction: ledgerEntries.direction,
        amount: ledgerEntries.amount,
        occurredAt: ledgerEntries.occurredAt,
        businessDate: ledgerEntries.businessDate,
        sourceType: ledgerEntries.sourceType,
        sourcePaymentId: ledgerEntries.sourcePaymentId,
        sourceCashSessionId: ledgerEntries.sourceCashSessionId,
        note: ledgerEntries.note,
        createdBy: ledgerEntries.createdBy,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          inArray(ledgerEntries.accountId, cashAccountIds),
          gte(ledgerEntries.businessDate, header.from),
          lte(ledgerEntries.businessDate, header.to),
        ),
      )
      .orderBy(desc(ledgerEntries.occurredAt), desc(ledgerEntries.id));

    const allCashEntriesUpToEnd = await tx
      .select({
        accountId: ledgerEntries.accountId,
        direction: ledgerEntries.direction,
        amount: ledgerEntries.amount,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          inArray(ledgerEntries.accountId, cashAccountIds),
          lte(ledgerEntries.businessDate, header.to),
        ),
      );

    const openSessionExpectedById = new Map<string, string>();
    for (const s of sessionRows) {
      if (s.status === 'open') {
        const sessionEntries = await tx
          .select({
            direction: ledgerEntries.direction,
            amount: ledgerEntries.amount,
          })
          .from(ledgerEntries)
          .where(
            and(
              eq(ledgerEntries.organizationId, organizationId),
              eq(ledgerEntries.accountId, s.accountId),
              gte(ledgerEntries.occurredAt, s.openedAt),
              lte(ledgerEntries.occurredAt, toUtc),
              ne(ledgerEntries.sourceType, 'cash_session'),
            ),
          );
        let expected = Money.fromString(s.openingAmount);
        for (const e of sessionEntries) {
          const amt = Money.fromString(e.amount);
          expected = e.direction === 'in' ? expected.add(amt) : expected.sub(amt);
        }
        openSessionExpectedById.set(s.id, expected.toFixed());
      }
    }

    const userIds = new Set<string>();
    for (const s of sessionRows) {
      userIds.add(s.openedBy);
      if (s.closedBy) userIds.add(s.closedBy);
    }
    for (const m of periodEntries) {
      userIds.add(m.createdBy);
    }

    const userRows =
      userIds.size > 0
        ? await tx
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(inArray(user.id, [...userIds]))
        : [];
    const userMap = new Map(userRows.map((u) => [u.id, u.name]));

    const paymentIds = [
      ...new Set(
        periodEntries.map((e) => e.sourcePaymentId).filter((id): id is string => id !== null),
      ),
    ];

    const methodConfigs = await tx
      .select({
        method: paymentMethodConfigs.method,
        labelOverride: paymentMethodConfigs.labelOverride,
      })
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));
    const methodOverrideMap = new Map(methodConfigs.map((c) => [c.method, c.labelOverride]));

    const paymentRows =
      paymentIds.length > 0
        ? await tx
            .select({
              id: payments.id,
              kind: payments.kind,
              method: payments.method,
              status: payments.status,
              saleVoucherType: sales.voucherType,
              saleSeries: sales.series,
              saleCorrelativo: sales.correlativo,
              saleInternalNumber: sales.internalNumber,
              purchaseVoucherType: purchases.voucherType,
              purchaseSeries: purchases.series,
              purchaseCorrelativo: purchases.correlativo,
            })
            .from(payments)
            .leftJoin(sales, eq(payments.saleId, sales.id))
            .leftJoin(purchases, eq(payments.purchaseId, purchases.id))
            .where(inArray(payments.id, paymentIds))
        : [];
    const paymentMap = new Map(paymentRows.map((p) => [p.id, p]));

    let totalInPen = Money.zero();
    let totalOutPen = Money.zero();
    let totalInUsd = Money.zero();
    let totalOutUsd = Money.zero();
    for (const entry of periodEntries) {
      const amt = Money.fromString(entry.amount);
      const entryCurrency = accountCurrencyMap.get(entry.accountId) ?? 'PEN';
      if (entryCurrency === 'USD') {
        if (entry.direction === 'in') {
          totalInUsd = totalInUsd.add(amt);
        } else {
          totalOutUsd = totalOutUsd.add(amt);
        }
      } else if (entry.direction === 'in') {
        totalInPen = totalInPen.add(amt);
      } else {
        totalOutPen = totalOutPen.add(amt);
      }
    }

    const penAccounts = cashAccounts.filter((acc) => acc.currency.trim() !== 'USD');
    const usdAccounts = cashAccounts.filter((acc) => acc.currency.trim() === 'USD');

    let closingBalancePen = Money.zero();
    for (const acc of penAccounts) {
      closingBalancePen = closingBalancePen.add(Money.fromString(acc.openingBalance));
    }
    let closingBalanceUsd = Money.zero();
    for (const acc of usdAccounts) {
      closingBalanceUsd = closingBalanceUsd.add(Money.fromString(acc.openingBalance));
    }
    for (const entry of allCashEntriesUpToEnd) {
      const amt = Money.fromString(entry.amount);
      const entryCurrency = accountCurrencyMap.get(entry.accountId) ?? 'PEN';
      if (entryCurrency === 'USD') {
        closingBalanceUsd =
          entry.direction === 'in' ? closingBalanceUsd.add(amt) : closingBalanceUsd.sub(amt);
      } else {
        closingBalancePen =
          entry.direction === 'in' ? closingBalancePen.add(amt) : closingBalancePen.sub(amt);
      }
    }

    const hasUsdActivity = usdAccounts.length > 0 || !totalInUsd.isZero() || !totalOutUsd.isZero();

    const sessions = sessionRows.map((s) => ({
      id: s.id,
      accountName: accountNameMap.get(s.accountId) ?? ACCOUNT_KIND_LABELS.cash_box,
      currency: accountCurrencyMap.get(s.accountId) ?? ('PEN' as const),
      status: s.status as 'open' | 'closed',
      openedAt: s.openedAt.toISOString(),
      openedByName: userMap.get(s.openedBy) ?? 'Equipo del negocio',
      closedAt: s.closedAt ? s.closedAt.toISOString() : null,
      closedByName: s.closedBy ? (userMap.get(s.closedBy) ?? 'Equipo del negocio') : null,
      openingAmount: Money.fromString(s.openingAmount).toFixed(),
      expectedAmount:
        s.status === 'open'
          ? (openSessionExpectedById.get(s.id) ?? Money.fromString(s.openingAmount).toFixed())
          : Money.fromString(s.expectedAmount ?? s.openingAmount).toFixed(),
      countedAmount: s.countedAmount ? Money.fromString(s.countedAmount).toFixed() : null,
      differenceAmount: s.differenceAmount ? Money.fromString(s.differenceAmount).toFixed() : null,
      closingNote: sanitizeHumanNote(s.closingNote) || null,
    }));

    const movements = periodEntries.map((entry) => {
      const linkedPayment = entry.sourcePaymentId
        ? paymentMap.get(entry.sourcePaymentId)
        : undefined;
      const methodLabel = linkedPayment
        ? getEffectiveMethodLabel(linkedPayment.method, methodOverrideMap)
        : ACCOUNT_KIND_LABELS.cash_box;

      let description = sanitizeHumanNote(entry.note);
      if (linkedPayment?.saleVoucherType) {
        const docLabel = formatDocumentDisplay(
          linkedPayment.saleVoucherType as VoucherType,
          linkedPayment.saleSeries,
          linkedPayment.saleCorrelativo,
          linkedPayment.saleInternalNumber ?? undefined,
        );
        description =
          linkedPayment.status === 'reversed' || entry.direction === 'out'
            ? `Reversión de cobro · ${docLabel}`
            : `Cobro · ${docLabel}`;
      } else if (linkedPayment?.purchaseVoucherType) {
        const docLabel = formatDocumentDisplay(
          linkedPayment.purchaseVoucherType as VoucherType,
          linkedPayment.purchaseSeries,
          linkedPayment.purchaseCorrelativo,
        );
        description =
          linkedPayment.status === 'reversed' || entry.direction === 'in'
            ? `Reversión de pago · ${docLabel}`
            : `Pago de compra · ${docLabel}`;
      } else if (!description) {
        description = LEDGER_SOURCE_LABELS[entry.sourceType as LedgerSourceType] ?? 'Movimiento';
      }

      const entryCurrency = accountCurrencyMap.get(entry.accountId) ?? 'PEN';
      return {
        id: entry.id,
        occurredAt: entry.occurredAt.toISOString(),
        businessDate: entry.businessDate,
        accountName: accountNameMap.get(entry.accountId) ?? ACCOUNT_KIND_LABELS.cash_box,
        currency: entryCurrency,
        amount: Money.fromString(entry.amount).toFixed(),
        direction: entry.direction as LedgerDirection,
        directionLabel: LEDGER_DIRECTION_LABELS[entry.direction as LedgerDirection],
        methodLabel,
        actorName: userMap.get(entry.createdBy) ?? 'Equipo del negocio',
        description,
        amountPen: entryCurrency === 'PEN' ? Money.fromString(entry.amount).toFixed() : '0.00',
      };
    });

    return {
      ...header,
      reportType: 'cash-today',
      hasData: sessions.length > 0 || movements.length > 0,
      currency: 'PEN',
      totalInPen: totalInPen.toFixed(),
      totalOutPen: totalOutPen.toFixed(),
      netChangePen: totalInPen.sub(totalOutPen).toFixed(),
      closingBalancePen: penAccounts.length > 0 ? closingBalancePen.toFixed() : null,
      totalInUsd: totalInUsd.toFixed(),
      totalOutUsd: totalOutUsd.toFixed(),
      netChangeUsd: totalInUsd.sub(totalOutUsd).toFixed(),
      closingBalanceUsd: usdAccounts.length > 0 ? closingBalanceUsd.toFixed() : null,
      hasUsdActivity,
      sessions,
      movements,
    };
  }

  private async buildCashFlow(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    header: Omit<
      CashFlowReport,
      | 'reportType'
      | 'hasData'
      | 'totalInPen'
      | 'totalOutPen'
      | 'netFlowPen'
      | 'totalInUsd'
      | 'totalOutUsd'
      | 'netFlowUsd'
      | 'accounts'
      | 'movements'
    >,
  ): Promise<CashFlowReport> {
    const accountRows = await tx
      .select({
        id: accounts.id,
        name: accounts.name,
        kind: accounts.kind,
        currency: accounts.currency,
        openingBalance: accounts.openingBalance,
        isActive: accounts.isActive,
      })
      .from(accounts)
      .where(eq(accounts.organizationId, organizationId))
      .orderBy(asc(accounts.kind), asc(accounts.name));

    const priorEntries = await tx
      .select({
        accountId: ledgerEntries.accountId,
        direction: ledgerEntries.direction,
        amount: ledgerEntries.amount,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          lt(ledgerEntries.businessDate, header.from),
        ),
      );

    const periodEntries = await tx
      .select({
        id: ledgerEntries.id,
        accountId: ledgerEntries.accountId,
        direction: ledgerEntries.direction,
        amount: ledgerEntries.amount,
        currency: ledgerEntries.currency,
        occurredAt: ledgerEntries.occurredAt,
        businessDate: ledgerEntries.businessDate,
        sourceType: ledgerEntries.sourceType,
        sourcePaymentId: ledgerEntries.sourcePaymentId,
        note: ledgerEntries.note,
        createdBy: ledgerEntries.createdBy,
      })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          gte(ledgerEntries.businessDate, header.from),
          lte(ledgerEntries.businessDate, header.to),
        ),
      )
      .orderBy(desc(ledgerEntries.occurredAt), desc(ledgerEntries.id));

    const actorIds = [...new Set(periodEntries.map((e) => e.createdBy))];
    const actorRows =
      actorIds.length > 0
        ? await tx
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(inArray(user.id, actorIds))
        : [];
    const actorMap = new Map(actorRows.map((a) => [a.id, a.name]));

    const methodConfigs = await tx
      .select({
        method: paymentMethodConfigs.method,
        labelOverride: paymentMethodConfigs.labelOverride,
      })
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));
    const methodOverrideMap = new Map(methodConfigs.map((c) => [c.method, c.labelOverride]));

    const paymentIds = [
      ...new Set(
        periodEntries.map((e) => e.sourcePaymentId).filter((id): id is string => id !== null),
      ),
    ];
    const paymentRows =
      paymentIds.length > 0
        ? await tx
            .select({
              id: payments.id,
              method: payments.method,
              status: payments.status,
              saleVoucherType: sales.voucherType,
              saleSeries: sales.series,
              saleCorrelativo: sales.correlativo,
              saleInternalNumber: sales.internalNumber,
              purchaseVoucherType: purchases.voucherType,
              purchaseSeries: purchases.series,
              purchaseCorrelativo: purchases.correlativo,
            })
            .from(payments)
            .leftJoin(sales, eq(payments.saleId, sales.id))
            .leftJoin(purchases, eq(payments.purchaseId, purchases.id))
            .where(inArray(payments.id, paymentIds))
        : [];
    const paymentMap = new Map(paymentRows.map((p) => [p.id, p]));

    const priorNetByAccount = new Map<string, Money>();
    for (const entry of priorEntries) {
      const prev = priorNetByAccount.get(entry.accountId) ?? Money.zero();
      const amt = Money.fromString(entry.amount);
      priorNetByAccount.set(
        entry.accountId,
        entry.direction === 'in' ? prev.add(amt) : prev.sub(amt),
      );
    }

    const periodAggByAccount = new Map<
      string,
      { totalIn: Money; totalOut: Money; count: number }
    >();
    for (const entry of periodEntries) {
      const agg = periodAggByAccount.get(entry.accountId) ?? {
        totalIn: Money.zero(),
        totalOut: Money.zero(),
        count: 0,
      };
      const amt = Money.fromString(entry.amount);
      if (entry.direction === 'in') {
        agg.totalIn = agg.totalIn.add(amt);
      } else {
        agg.totalOut = agg.totalOut.add(amt);
      }
      agg.count += 1;
      periodAggByAccount.set(entry.accountId, agg);
    }

    const accountMap = new Map(accountRows.map((a) => [a.id, a]));
    const visibleAccounts = accountRows.filter(
      (a) => a.isActive || (periodAggByAccount.get(a.id)?.count ?? 0) > 0,
    );

    let totalInPen = Money.zero();
    let totalOutPen = Money.zero();
    let totalInUsd = Money.zero();
    let totalOutUsd = Money.zero();

    const accountSummaries = visibleAccounts.map((acc) => {
      const priorNet = priorNetByAccount.get(acc.id) ?? Money.zero();
      const openingPeriodBalance = Money.fromString(acc.openingBalance).add(priorNet);
      const agg = periodAggByAccount.get(acc.id) ?? {
        totalIn: Money.zero(),
        totalOut: Money.zero(),
        count: 0,
      };
      const netFlow = agg.totalIn.sub(agg.totalOut);
      const closingPeriodBalance = openingPeriodBalance.add(netFlow);

      if (acc.currency === 'USD') {
        totalInUsd = totalInUsd.add(agg.totalIn);
        totalOutUsd = totalOutUsd.add(agg.totalOut);
      } else {
        totalInPen = totalInPen.add(agg.totalIn);
        totalOutPen = totalOutPen.add(agg.totalOut);
      }

      return {
        accountId: acc.id,
        accountName: acc.name,
        kind: acc.kind as AccountKind,
        kindLabel: ACCOUNT_KIND_LABELS[acc.kind as AccountKind],
        currency: acc.currency as Currency,
        openingPeriodBalance: openingPeriodBalance.toFixed(),
        totalIn: agg.totalIn.toFixed(),
        totalOut: agg.totalOut.toFixed(),
        netFlow: netFlow.toFixed(),
        closingPeriodBalance: closingPeriodBalance.toFixed(),
        movementCount: agg.count,
      };
    });

    const movements = periodEntries.slice(0, 500).map((entry) => {
      const account = accountMap.get(entry.accountId);
      const linkedPayment = entry.sourcePaymentId
        ? paymentMap.get(entry.sourcePaymentId)
        : undefined;
      const methodLabel = linkedPayment
        ? getEffectiveMethodLabel(linkedPayment.method, methodOverrideMap)
        : ACCOUNT_KIND_LABELS[(account?.kind ?? 'cash_box') as AccountKind];

      let description = sanitizeHumanNote(entry.note);
      if (linkedPayment?.saleVoucherType) {
        const docLabel = formatDocumentDisplay(
          linkedPayment.saleVoucherType as VoucherType,
          linkedPayment.saleSeries,
          linkedPayment.saleCorrelativo,
          linkedPayment.saleInternalNumber ?? undefined,
        );
        description =
          linkedPayment.status === 'reversed' || entry.direction === 'out'
            ? `Reversión de cobro · ${docLabel}`
            : `Cobro · ${docLabel}`;
      } else if (linkedPayment?.purchaseVoucherType) {
        const docLabel = formatDocumentDisplay(
          linkedPayment.purchaseVoucherType as VoucherType,
          linkedPayment.purchaseSeries,
          linkedPayment.purchaseCorrelativo,
        );
        description =
          linkedPayment.status === 'reversed' || entry.direction === 'in'
            ? `Reversión de pago · ${docLabel}`
            : `Pago · ${docLabel}`;
      } else if (!description) {
        description = LEDGER_SOURCE_LABELS[entry.sourceType as LedgerSourceType] ?? 'Movimiento';
      }

      return {
        id: entry.id,
        occurredAt: entry.occurredAt.toISOString(),
        businessDate: entry.businessDate,
        accountName: account?.name ?? 'Cuenta',
        currency: entry.currency as Currency,
        direction: entry.direction as LedgerDirection,
        directionLabel: LEDGER_DIRECTION_LABELS[entry.direction as LedgerDirection],
        methodLabel,
        actorName: actorMap.get(entry.createdBy) ?? 'Equipo del negocio',
        description,
        amount: Money.fromString(entry.amount).toFixed(),
      };
    });

    return {
      ...header,
      reportType: 'cash-flow',
      hasData:
        accountSummaries.length > 0 &&
        (movements.length > 0 ||
          accountSummaries.some((a) => !Money.fromString(a.openingPeriodBalance).isZero())),
      totalInPen: totalInPen.toFixed(),
      totalOutPen: totalOutPen.toFixed(),
      netFlowPen: totalInPen.sub(totalOutPen).toFixed(),
      totalInUsd: totalInUsd.toFixed(),
      totalOutUsd: totalOutUsd.toFixed(),
      netFlowUsd: totalInUsd.sub(totalOutUsd).toFixed(),
      accounts: accountSummaries,
      movements,
    };
  }

  private async buildAgingReport(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    reportType: 'receivables-aging' | 'payables-aging',
    today: string,
    header: Omit<
      ReceivablesAgingReport,
      | 'reportType'
      | 'hasData'
      | 'asOfDate'
      | 'totalPendingPen'
      | 'currentPen'
      | 'overduePen'
      | 'overdueCount'
      | 'totalCount'
      | 'buckets'
      | 'byParty'
      | 'items'
    >,
  ): Promise<ReceivablesAgingReport | PayablesAgingReport> {
    const asOfDate =
      header.preset === 'this_month' || header.preset === 'today' ? today : header.to;
    const targetKind = reportType === 'receivables-aging' ? 'receivable' : 'payable';

    const obligationRows = await tx
      .select({
        id: paymentObligations.id,
        kind: paymentObligations.kind,
        saleId: paymentObligations.saleId,
        purchaseId: paymentObligations.purchaseId,
        dueDate: paymentObligations.dueDate,
        expectedAmount: paymentObligations.expectedAmount,
        status: paymentObligations.status,
      })
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, organizationId),
          eq(paymentObligations.kind, targetKind),
        ),
      )
      .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

    const obligationIds = obligationRows.map((o) => o.id);
    const allocationRows =
      obligationIds.length > 0
        ? await tx
            .select({
              obligationId: paymentAllocations.obligationId,
              allocatedAmount: paymentAllocations.allocatedAmount,
              paymentDate: payments.paymentDate,
              paymentStatus: payments.status,
            })
            .from(paymentAllocations)
            .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
            .where(
              and(
                eq(paymentAllocations.organizationId, organizationId),
                inArray(paymentAllocations.obligationId, obligationIds),
                eq(payments.status, 'settled'),
                lte(payments.paymentDate, asOfDate),
              ),
            )
        : [];

    const paidByObligation = new Map<string, Money>();
    for (const alloc of allocationRows) {
      const prev = paidByObligation.get(alloc.obligationId) ?? Money.zero();
      paidByObligation.set(alloc.obligationId, prev.add(Money.fromString(alloc.allocatedAmount)));
    }

    const saleIds = [
      ...new Set(obligationRows.map((o) => o.saleId).filter((id): id is string => id !== null)),
    ];
    const purchaseIds = [
      ...new Set(obligationRows.map((o) => o.purchaseId).filter((id): id is string => id !== null)),
    ];

    const saleRows =
      saleIds.length > 0
        ? await tx
            .select({
              id: sales.id,
              voucherType: sales.voucherType,
              series: sales.series,
              correlativo: sales.correlativo,
              internalNumber: sales.internalNumber,
              issueDate: sales.issueDate,
              currency: sales.currency,
              exchangeRate: sales.exchangeRate,
              status: sales.status,
              counterpartyId: sales.counterpartyId,
            })
            .from(sales)
            .where(inArray(sales.id, saleIds))
        : [];
    const saleMap = new Map(saleRows.map((s) => [s.id, s]));

    const purchaseRows =
      purchaseIds.length > 0
        ? await tx
            .select({
              id: purchases.id,
              voucherType: purchases.voucherType,
              series: purchases.series,
              correlativo: purchases.correlativo,
              issueDate: purchases.issueDate,
              currency: purchases.currency,
              exchangeRate: purchases.exchangeRate,
              status: purchases.status,
              supplierId: purchases.supplierId,
            })
            .from(purchases)
            .where(inArray(purchases.id, purchaseIds))
        : [];
    const purchaseMap = new Map(purchaseRows.map((p) => [p.id, p]));

    const partyIds = [
      ...new Set([
        ...saleRows.map((s) => s.counterpartyId).filter((id): id is string => id !== null),
        ...purchaseRows.map((p) => p.supplierId),
      ]),
    ];

    const partyRows =
      partyIds.length > 0
        ? await tx
            .select({
              id: counterparties.id,
              legalName: counterparties.legalName,
              tradeName: counterparties.tradeName,
              documentType: counterparties.documentType,
              documentNumber: counterparties.documentNumber,
            })
            .from(counterparties)
            .where(inArray(counterparties.id, partyIds))
        : [];
    const partyMap = new Map(partyRows.map((p) => [p.id, p]));

    const openItems: Array<{
      obligationId: string;
      partyId: string;
      partyName: string;
      documentLabel: string;
      documentNumber: string;
      voucherLabel: string;
      issueDate: string;
      dueDate: string;
      daysPastDue: number;
      isOverdue: boolean;
      bucket: AgingBucket;
      currency: Currency;
      expectedAmount: string;
      paidAmount: string;
      pendingAmount: string;
      pendingPen: string;
      statusLabel: string;
    }> = [];

    for (const ob of obligationRows) {
      const sale = ob.saleId ? saleMap.get(ob.saleId) : undefined;
      const purchase = ob.purchaseId ? purchaseMap.get(ob.purchaseId) : undefined;

      if (sale && (sale.status === 'voided' || sale.issueDate > asOfDate)) {
        continue;
      }
      if (purchase && (purchase.status === 'voided' || purchase.issueDate > asOfDate)) {
        continue;
      }
      if (!sale && !purchase) {
        continue;
      }

      const expected = Money.fromString(ob.expectedAmount);
      const paid = paidByObligation.get(ob.id) ?? Money.zero();
      const pending = expected.sub(paid);
      if (!pending.isPositive()) {
        continue;
      }

      const currency = (sale?.currency ?? purchase?.currency ?? 'PEN') as Currency;
      const exchangeRate = sale?.exchangeRate ?? purchase?.exchangeRate ?? null;
      const pendingPen = toPenAmount(pending, currency, exchangeRate);
      const daysPastDue = diffCalendarDays(ob.dueDate, asOfDate);
      const isOverdue = daysPastDue > 0;
      const bucket = classifyAgingBucket(daysPastDue);

      const partyId = (sale?.counterpartyId ?? purchase?.supplierId) as string;
      const party = partyMap.get(partyId);
      const partyName = party?.tradeName?.trim() || party?.legalName || 'Sin identificar';
      const docType = (party?.documentType ?? '0') as CounterpartyDocumentType;
      const documentLabel = DOCUMENT_TYPE_LABELS[docType] ?? 'Documento';
      const documentNumber = party?.documentNumber ?? '—';

      const voucherLabel = sale
        ? formatDocumentDisplay(
            sale.voucherType as VoucherType,
            sale.series,
            sale.correlativo,
            sale.internalNumber,
          )
        : purchase
          ? formatDocumentDisplay(
              purchase.voucherType as VoucherType,
              purchase.series,
              purchase.correlativo,
            )
          : '—';

      const statusLabel = isOverdue
        ? 'Vencido'
        : paid.isPositive()
          ? 'Abonado parcial'
          : 'Pendiente';

      openItems.push({
        obligationId: ob.id,
        partyId,
        partyName,
        documentLabel,
        documentNumber,
        voucherLabel,
        issueDate: sale?.issueDate ?? purchase?.issueDate ?? ob.dueDate,
        dueDate: ob.dueDate,
        daysPastDue,
        isOverdue,
        bucket,
        currency,
        expectedAmount: expected.toFixed(),
        paidAmount: paid.toFixed(),
        pendingAmount: pending.toFixed(),
        pendingPen: pendingPen.toFixed(),
        statusLabel,
      });
    }

    const summary = calculateAgingSummary(
      openItems.map((i) => ({ pendingPen: i.pendingPen, dueDate: i.dueDate })),
      asOfDate,
    );

    const byPartyMap = new Map<
      string,
      {
        partyId: string;
        partyName: string;
        documentLabel: string;
        documentNumber: string;
        totalPendingPen: Money;
        currentPen: Money;
        overduePen: Money;
        bucket0To30Pen: Money;
        bucket31To60Pen: Money;
        bucket61To90Pen: Money;
        bucket90PlusPen: Money;
        pendingItemsCount: number;
      }
    >();

    for (const item of openItems) {
      const existing = byPartyMap.get(item.partyId) ?? {
        partyId: item.partyId,
        partyName: item.partyName,
        documentLabel: item.documentLabel,
        documentNumber: item.documentNumber,
        totalPendingPen: Money.zero(),
        currentPen: Money.zero(),
        overduePen: Money.zero(),
        bucket0To30Pen: Money.zero(),
        bucket31To60Pen: Money.zero(),
        bucket61To90Pen: Money.zero(),
        bucket90PlusPen: Money.zero(),
        pendingItemsCount: 0,
      };
      const pendingPen = Money.fromString(item.pendingPen);
      existing.totalPendingPen = existing.totalPendingPen.add(pendingPen);
      if (item.isOverdue) {
        existing.overduePen = existing.overduePen.add(pendingPen);
      } else {
        existing.currentPen = existing.currentPen.add(pendingPen);
      }
      if (item.bucket === '0-30') {
        existing.bucket0To30Pen = existing.bucket0To30Pen.add(pendingPen);
      } else if (item.bucket === '31-60') {
        existing.bucket31To60Pen = existing.bucket31To60Pen.add(pendingPen);
      } else if (item.bucket === '61-90') {
        existing.bucket61To90Pen = existing.bucket61To90Pen.add(pendingPen);
      } else {
        existing.bucket90PlusPen = existing.bucket90PlusPen.add(pendingPen);
      }
      existing.pendingItemsCount += 1;
      byPartyMap.set(item.partyId, existing);
    }

    const byParty = [...byPartyMap.values()]
      .sort((a, b) => {
        if (b.totalPendingPen.gt(a.totalPendingPen)) return 1;
        if (b.totalPendingPen.lt(a.totalPendingPen)) return -1;
        return a.partyName.localeCompare(b.partyName, 'es');
      })
      .map((p) => ({
        partyId: p.partyId,
        partyName: p.partyName,
        documentLabel: p.documentLabel,
        documentNumber: p.documentNumber,
        totalPendingPen: p.totalPendingPen.toFixed(),
        currentPen: p.currentPen.toFixed(),
        overduePen: p.overduePen.toFixed(),
        bucket0To30Pen: p.bucket0To30Pen.toFixed(),
        bucket31To60Pen: p.bucket31To60Pen.toFixed(),
        bucket61To90Pen: p.bucket61To90Pen.toFixed(),
        bucket90PlusPen: p.bucket90PlusPen.toFixed(),
        pendingItemsCount: p.pendingItemsCount,
      }));

    return {
      ...header,
      reportType,
      hasData: openItems.length > 0,
      asOfDate,
      totalPendingPen: summary.totalPendingPen,
      currentPen: summary.currentPen,
      overduePen: summary.overduePen,
      overdueCount: summary.overdueCount,
      totalCount: summary.totalCount,
      buckets: summary.buckets,
      byParty,
      items: openItems.map(({ partyId: _partyId, ...rest }) => rest),
    };
  }

  private async buildSalesPeriod(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    header: Omit<
      SalesPeriodReport,
      | 'reportType'
      | 'hasData'
      | 'salesCount'
      | 'voidedCount'
      | 'totalNetPen'
      | 'totalIgvPen'
      | 'totalPen'
      | 'collectedPen'
      | 'pendingPen'
      | 'byCustomer'
      | 'items'
    >,
  ): Promise<SalesPeriodReport> {
    const saleRows = await tx
      .select({
        id: sales.id,
        internalNumber: sales.internalNumber,
        voucherType: sales.voucherType,
        series: sales.series,
        correlativo: sales.correlativo,
        issueDate: sales.issueDate,
        counterpartyId: sales.counterpartyId,
        currency: sales.currency,
        exchangeRate: sales.exchangeRate,
        subtotal: sales.subtotal,
        discountAmount: sales.discountAmount,
        igvAmount: sales.igvAmount,
        total: sales.total,
        status: sales.status,
        createdBy: sales.createdBy,
        customerLegalName: counterparties.legalName,
        customerTradeName: counterparties.tradeName,
        customerDocType: counterparties.documentType,
        customerDocNumber: counterparties.documentNumber,
      })
      .from(sales)
      .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
      .where(
        and(
          eq(sales.organizationId, organizationId),
          gte(sales.issueDate, header.from),
          lte(sales.issueDate, header.to),
        ),
      )
      .orderBy(desc(sales.issueDate), desc(sales.internalNumber));

    const saleIds = saleRows.map((s) => s.id);
    const settledPayments =
      saleIds.length > 0
        ? await tx
            .select({
              saleId: paymentObligations.saleId,
              amount: paymentAllocations.allocatedAmount,
              currency: payments.currency,
              exchangeRate: payments.exchangeRate,
            })
            .from(paymentAllocations)
            .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
            .innerJoin(
              paymentObligations,
              eq(paymentAllocations.obligationId, paymentObligations.id),
            )
            .where(
              and(
                eq(paymentAllocations.organizationId, organizationId),
                inArray(paymentObligations.saleId, saleIds),
                eq(payments.status, 'settled'),
              ),
            )
        : [];

    const collectedPenBySale = new Map<string, Money>();
    for (const p of settledPayments) {
      if (!p.saleId) continue;
      const prev = collectedPenBySale.get(p.saleId) ?? Money.zero();
      const amtPen = toPenAmount(Money.fromString(p.amount), p.currency, p.exchangeRate);
      collectedPenBySale.set(p.saleId, prev.add(amtPen));
    }

    const sellerIds = [...new Set(saleRows.map((s) => s.createdBy))];
    const sellerRows =
      sellerIds.length > 0
        ? await tx
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(inArray(user.id, sellerIds))
        : [];
    const sellerMap = new Map(sellerRows.map((u) => [u.id, u.name]));

    let salesCount = 0;
    let voidedCount = 0;
    let totalNetPen = Money.zero();
    let totalIgvPen = Money.zero();
    let totalPen = Money.zero();
    let collectedPen = Money.zero();
    let pendingPen = Money.zero();

    const customerMap = new Map<
      string,
      {
        customerName: string;
        documentLabel: string;
        documentNumber: string;
        salesCount: number;
        totalPen: Money;
        collectedPen: Money;
        pendingPen: Money;
      }
    >();

    const items = saleRows.map((row) => {
      const sign = documentSign(row.voucherType as VoucherType);
      const netOrig = Money.fromString(row.subtotal).sub(Money.fromString(row.discountAmount));
      const igvOrig = Money.fromString(row.igvAmount);
      const totalOrig = Money.fromString(row.total);

      const netPenRow = signedMoney(toPenAmount(netOrig, row.currency, row.exchangeRate), sign);
      const igvPenRow = signedMoney(toPenAmount(igvOrig, row.currency, row.exchangeRate), sign);
      const totalPenRow = signedMoney(toPenAmount(totalOrig, row.currency, row.exchangeRate), sign);

      const rawCollectedPen = collectedPenBySale.get(row.id) ?? Money.zero();
      const rowCollectedPen =
        row.status === 'voided'
          ? Money.zero()
          : rawCollectedPen.gt(totalPenRow) && sign === 1
            ? totalPenRow
            : rawCollectedPen;
      const rowPendingPen =
        row.status === 'voided' || sign === -1
          ? Money.zero()
          : totalPenRow.sub(rowCollectedPen).isPositive()
            ? totalPenRow.sub(rowCollectedPen)
            : Money.zero();

      const customerName =
        row.customerTradeName?.trim() || row.customerLegalName || 'Sin cliente (anulado)';
      const docType = (row.customerDocType ?? '0') as CounterpartyDocumentType;
      const documentLabel = DOCUMENT_TYPE_LABELS[docType] ?? 'Documento';
      const documentNumber = row.customerDocNumber ?? '—';

      let paymentStatusLabel = 'Por cobrar';
      if (row.status === 'voided') {
        voidedCount += 1;
        paymentStatusLabel = 'Anulada';
      } else {
        salesCount += 1;
        totalNetPen = totalNetPen.add(netPenRow);
        totalIgvPen = totalIgvPen.add(igvPenRow);
        totalPen = totalPen.add(totalPenRow);
        collectedPen = collectedPen.add(rowCollectedPen);
        pendingPen = pendingPen.add(rowPendingPen);

        if (sign === -1) {
          paymentStatusLabel = 'Nota de crédito';
        } else if (rowPendingPen.isZero()) {
          paymentStatusLabel = 'Cobrada';
        } else if (rowCollectedPen.isPositive()) {
          paymentStatusLabel = 'Parcial';
        }

        const custKey = row.counterpartyId ?? `anon:${documentNumber}`;
        const existingCust = customerMap.get(custKey) ?? {
          customerName,
          documentLabel,
          documentNumber,
          salesCount: 0,
          totalPen: Money.zero(),
          collectedPen: Money.zero(),
          pendingPen: Money.zero(),
        };
        existingCust.salesCount += 1;
        existingCust.totalPen = existingCust.totalPen.add(totalPenRow);
        existingCust.collectedPen = existingCust.collectedPen.add(rowCollectedPen);
        existingCust.pendingPen = existingCust.pendingPen.add(rowPendingPen);
        customerMap.set(custKey, existingCust);
      }

      return {
        saleId: row.id,
        issueDate: row.issueDate,
        voucherLabel: formatDocumentDisplay(
          row.voucherType as VoucherType,
          row.series,
          row.correlativo,
          row.internalNumber,
        ),
        customerName,
        customerDocument:
          documentNumber === '—' ? documentLabel : `${documentLabel} ${documentNumber}`,
        currency: row.currency as Currency,
        subtotal: signedMoney(netOrig, sign).toFixed(),
        igvAmount: signedMoney(igvOrig, sign).toFixed(),
        total: signedMoney(totalOrig, sign).toFixed(),
        totalPen: totalPenRow.toFixed(),
        statusLabel: DOCUMENT_STATUS_LABELS[row.status as DocumentStatus] ?? row.status,
        paymentStatusLabel,
        sellerName: sellerMap.get(row.createdBy) ?? 'Equipo del negocio',
      };
    });

    const byCustomer = [...customerMap.values()]
      .sort((a, b) => {
        if (b.totalPen.gt(a.totalPen)) return 1;
        if (b.totalPen.lt(a.totalPen)) return -1;
        return a.customerName.localeCompare(b.customerName, 'es');
      })
      .map((c) => ({
        customerName: c.customerName,
        documentLabel: c.documentLabel,
        documentNumber: c.documentNumber,
        salesCount: c.salesCount,
        totalPen: c.totalPen.toFixed(),
        collectedPen: c.collectedPen.toFixed(),
        pendingPen: c.pendingPen.toFixed(),
      }));

    return {
      ...header,
      reportType: 'sales-period',
      hasData: items.length > 0,
      salesCount,
      voidedCount,
      totalNetPen: totalNetPen.toFixed(),
      totalIgvPen: totalIgvPen.toFixed(),
      totalPen: totalPen.toFixed(),
      collectedPen: collectedPen.toFixed(),
      pendingPen: pendingPen.toFixed(),
      byCustomer,
      items,
    };
  }

  private async buildPurchasesPeriod(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    header: Omit<
      PurchasesPeriodReport,
      | 'reportType'
      | 'hasData'
      | 'purchasesCount'
      | 'voidedCount'
      | 'totalNetPen'
      | 'deductibleIgvPen'
      | 'nonDeductibleIgvPen'
      | 'totalPen'
      | 'paidPen'
      | 'pendingPen'
      | 'bySupplier'
      | 'items'
    >,
  ): Promise<PurchasesPeriodReport> {
    const purchaseRows = await tx
      .select({
        id: purchases.id,
        supplierId: purchases.supplierId,
        voucherType: purchases.voucherType,
        series: purchases.series,
        correlativo: purchases.correlativo,
        issueDate: purchases.issueDate,
        currency: purchases.currency,
        exchangeRate: purchases.exchangeRate,
        subtotal: purchases.subtotal,
        discountAmount: purchases.discountAmount,
        igvAmount: purchases.igvAmount,
        total: purchases.total,
        isCreditFiscal: purchases.isCreditFiscal,
        status: purchases.status,
        supplierLegalName: counterparties.legalName,
        supplierTradeName: counterparties.tradeName,
        supplierDocType: counterparties.documentType,
        supplierDocNumber: counterparties.documentNumber,
      })
      .from(purchases)
      .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
      .where(
        and(
          eq(purchases.organizationId, organizationId),
          gte(purchases.issueDate, header.from),
          lte(purchases.issueDate, header.to),
        ),
      )
      .orderBy(desc(purchases.issueDate), desc(purchases.internalNumber));

    const purchaseIds = purchaseRows.map((p) => p.id);
    const settledPayments =
      purchaseIds.length > 0
        ? await tx
            .select({
              purchaseId: paymentObligations.purchaseId,
              amount: paymentAllocations.allocatedAmount,
              currency: payments.currency,
              exchangeRate: payments.exchangeRate,
            })
            .from(paymentAllocations)
            .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
            .innerJoin(
              paymentObligations,
              eq(paymentAllocations.obligationId, paymentObligations.id),
            )
            .where(
              and(
                eq(paymentAllocations.organizationId, organizationId),
                inArray(paymentObligations.purchaseId, purchaseIds),
                eq(payments.status, 'settled'),
              ),
            )
        : [];

    const paidPenByPurchase = new Map<string, Money>();
    for (const p of settledPayments) {
      if (!p.purchaseId) continue;
      const prev = paidPenByPurchase.get(p.purchaseId) ?? Money.zero();
      const amtPen = toPenAmount(Money.fromString(p.amount), p.currency, p.exchangeRate);
      paidPenByPurchase.set(p.purchaseId, prev.add(amtPen));
    }

    let purchasesCount = 0;
    let voidedCount = 0;
    let totalNetPen = Money.zero();
    let deductibleIgvPen = Money.zero();
    let nonDeductibleIgvPen = Money.zero();
    let totalPen = Money.zero();
    let paidPen = Money.zero();
    let pendingPen = Money.zero();

    const supplierMap = new Map<
      string,
      {
        supplierName: string;
        documentLabel: string;
        documentNumber: string;
        purchasesCount: number;
        totalPen: Money;
        deductibleIgvPen: Money;
        paidPen: Money;
        pendingPen: Money;
      }
    >();

    const items = purchaseRows.map((row) => {
      const sign = documentSign(row.voucherType as VoucherType);
      const netOrig = Money.fromString(row.subtotal).sub(Money.fromString(row.discountAmount));
      const igvOrig = Money.fromString(row.igvAmount);
      const totalOrig = Money.fromString(row.total);

      const netPenRow = signedMoney(toPenAmount(netOrig, row.currency, row.exchangeRate), sign);
      const igvPenRow = signedMoney(toPenAmount(igvOrig, row.currency, row.exchangeRate), sign);
      const totalPenRow = signedMoney(toPenAmount(totalOrig, row.currency, row.exchangeRate), sign);

      const rawPaidPen = paidPenByPurchase.get(row.id) ?? Money.zero();
      const rowPaidPen =
        row.status === 'voided'
          ? Money.zero()
          : rawPaidPen.gt(totalPenRow) && sign === 1
            ? totalPenRow
            : rawPaidPen;
      const rowPendingPen =
        row.status === 'voided' || sign === -1
          ? Money.zero()
          : totalPenRow.sub(rowPaidPen).isPositive()
            ? totalPenRow.sub(rowPaidPen)
            : Money.zero();

      const supplierName = row.supplierTradeName?.trim() || row.supplierLegalName;
      const docType = row.supplierDocType as CounterpartyDocumentType;
      const documentLabel = DOCUMENT_TYPE_LABELS[docType] ?? 'Documento';

      let paymentStatusLabel = 'Por pagar';
      if (row.status === 'voided') {
        voidedCount += 1;
        paymentStatusLabel = 'Anulada';
      } else {
        purchasesCount += 1;
        totalNetPen = totalNetPen.add(netPenRow);
        totalPen = totalPen.add(totalPenRow);
        paidPen = paidPen.add(rowPaidPen);
        pendingPen = pendingPen.add(rowPendingPen);

        if (row.isCreditFiscal) {
          deductibleIgvPen = deductibleIgvPen.add(igvPenRow);
        } else {
          nonDeductibleIgvPen = nonDeductibleIgvPen.add(igvPenRow);
        }

        if (sign === -1) {
          paymentStatusLabel = 'Nota de crédito';
        } else if (rowPendingPen.isZero()) {
          paymentStatusLabel = 'Pagada';
        } else if (rowPaidPen.isPositive()) {
          paymentStatusLabel = 'Parcial';
        }

        const existingSup = supplierMap.get(row.supplierId) ?? {
          supplierName,
          documentLabel,
          documentNumber: row.supplierDocNumber,
          purchasesCount: 0,
          totalPen: Money.zero(),
          deductibleIgvPen: Money.zero(),
          paidPen: Money.zero(),
          pendingPen: Money.zero(),
        };
        existingSup.purchasesCount += 1;
        existingSup.totalPen = existingSup.totalPen.add(totalPenRow);
        if (row.isCreditFiscal) {
          existingSup.deductibleIgvPen = existingSup.deductibleIgvPen.add(igvPenRow);
        }
        existingSup.paidPen = existingSup.paidPen.add(rowPaidPen);
        existingSup.pendingPen = existingSup.pendingPen.add(rowPendingPen);
        supplierMap.set(row.supplierId, existingSup);
      }

      return {
        purchaseId: row.id,
        issueDate: row.issueDate,
        voucherLabel: formatDocumentDisplay(
          row.voucherType as VoucherType,
          row.series,
          row.correlativo,
        ),
        supplierName,
        supplierDocument: `${documentLabel} ${row.supplierDocNumber}`,
        currency: row.currency as Currency,
        subtotal: signedMoney(netOrig, sign).toFixed(),
        igvAmount: signedMoney(igvOrig, sign).toFixed(),
        total: signedMoney(totalOrig, sign).toFixed(),
        totalPen: totalPenRow.toFixed(),
        deductibleIgvLabel: row.isCreditFiscal ? 'Sí' : 'No',
        isDeductibleIgv: row.isCreditFiscal,
        statusLabel: DOCUMENT_STATUS_LABELS[row.status as DocumentStatus] ?? row.status,
        paymentStatusLabel,
      };
    });

    const bySupplier = [...supplierMap.values()]
      .sort((a, b) => {
        if (b.totalPen.gt(a.totalPen)) return 1;
        if (b.totalPen.lt(a.totalPen)) return -1;
        return a.supplierName.localeCompare(b.supplierName, 'es');
      })
      .map((s) => ({
        supplierName: s.supplierName,
        documentLabel: s.documentLabel,
        documentNumber: s.documentNumber,
        purchasesCount: s.purchasesCount,
        totalPen: s.totalPen.toFixed(),
        deductibleIgvPen: s.deductibleIgvPen.toFixed(),
        paidPen: s.paidPen.toFixed(),
        pendingPen: s.pendingPen.toFixed(),
      }));

    return {
      ...header,
      reportType: 'purchases-period',
      hasData: items.length > 0,
      purchasesCount,
      voidedCount,
      totalNetPen: totalNetPen.toFixed(),
      deductibleIgvPen: deductibleIgvPen.toFixed(),
      nonDeductibleIgvPen: nonDeductibleIgvPen.toFixed(),
      totalPen: totalPen.toFixed(),
      paidPen: paidPen.toFixed(),
      pendingPen: pendingPen.toFixed(),
      bySupplier,
      items,
    };
  }

  private async buildIgvMonthly(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    header: Omit<
      IgvMonthlyReport,
      | 'reportType'
      | 'hasData'
      | 'salesCount'
      | 'deductiblePurchasesCount'
      | 'nonDeductiblePurchasesCount'
      | 'salesIgvPen'
      | 'purchasesValidIgvPen'
      | 'purchasesNonDeductibleIgvPen'
      | 'netIgvPen'
      | 'amountToPayPen'
      | 'favorBalancePen'
      | 'status'
      | 'documents'
    >,
  ): Promise<IgvMonthlyReport> {
    const saleRows = await tx
      .select({
        internalNumber: sales.internalNumber,
        voucherType: sales.voucherType,
        series: sales.series,
        correlativo: sales.correlativo,
        issueDate: sales.issueDate,
        currency: sales.currency,
        exchangeRate: sales.exchangeRate,
        subtotal: sales.subtotal,
        discountAmount: sales.discountAmount,
        igvAmount: sales.igvAmount,
        total: sales.total,
        customerLegalName: counterparties.legalName,
        customerTradeName: counterparties.tradeName,
        customerDocType: counterparties.documentType,
        customerDocNumber: counterparties.documentNumber,
      })
      .from(sales)
      .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.status, 'confirmed'),
          gte(sales.issueDate, header.from),
          lte(sales.issueDate, header.to),
        ),
      )
      .orderBy(desc(sales.issueDate), desc(sales.internalNumber));

    const purchaseRows = await tx
      .select({
        voucherType: purchases.voucherType,
        series: purchases.series,
        correlativo: purchases.correlativo,
        issueDate: purchases.issueDate,
        currency: purchases.currency,
        exchangeRate: purchases.exchangeRate,
        subtotal: purchases.subtotal,
        discountAmount: purchases.discountAmount,
        igvAmount: purchases.igvAmount,
        total: purchases.total,
        isCreditFiscal: purchases.isCreditFiscal,
        supplierLegalName: counterparties.legalName,
        supplierTradeName: counterparties.tradeName,
        supplierDocType: counterparties.documentType,
        supplierDocNumber: counterparties.documentNumber,
      })
      .from(purchases)
      .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
      .where(
        and(
          eq(purchases.organizationId, organizationId),
          eq(purchases.status, 'confirmed'),
          gte(purchases.issueDate, header.from),
          lte(purchases.issueDate, header.to),
        ),
      )
      .orderBy(desc(purchases.issueDate), desc(purchases.internalNumber));

    let salesIgv = Money.zero();
    let validPurchasesIgv = Money.zero();
    let nonDeductiblePurchasesIgv = Money.zero();
    let deductiblePurchasesCount = 0;
    let nonDeductiblePurchasesCount = 0;

    const documents: IgvMonthlyReport['documents'] = [];

    for (const row of saleRows) {
      const sign = documentSign(row.voucherType as VoucherType);
      const basePen = signedMoney(
        toPenAmount(
          Money.fromString(row.subtotal).sub(Money.fromString(row.discountAmount)),
          row.currency,
          row.exchangeRate,
        ),
        sign,
      );
      const igvPen = signedMoney(
        toPenAmount(Money.fromString(row.igvAmount), row.currency, row.exchangeRate),
        sign,
      );
      const totalPen = signedMoney(
        toPenAmount(Money.fromString(row.total), row.currency, row.exchangeRate),
        sign,
      );

      salesIgv = salesIgv.add(igvPen);
      const docType = (row.customerDocType ?? '0') as CounterpartyDocumentType;
      const docLabel = DOCUMENT_TYPE_LABELS[docType] ?? 'Documento';

      documents.push({
        kind: 'sale',
        kindLabel: 'Venta',
        issueDate: row.issueDate,
        voucherLabel: formatDocumentDisplay(
          row.voucherType as VoucherType,
          row.series,
          row.correlativo,
          row.internalNumber,
        ),
        partyName: row.customerTradeName?.trim() || row.customerLegalName || 'Cliente',
        partyDocument: row.customerDocNumber ? `${docLabel} ${row.customerDocNumber}` : docLabel,
        baseAmountPen: basePen.toFixed(),
        igvPen: igvPen.toFixed(),
        totalPen: totalPen.toFixed(),
        appliesToBalanceLabel: sign === -1 ? 'Resta IGV (nota)' : 'Suma IGV',
      });
    }

    for (const row of purchaseRows) {
      const sign = documentSign(row.voucherType as VoucherType);
      const basePen = signedMoney(
        toPenAmount(
          Money.fromString(row.subtotal).sub(Money.fromString(row.discountAmount)),
          row.currency,
          row.exchangeRate,
        ),
        sign,
      );
      const igvPen = signedMoney(
        toPenAmount(Money.fromString(row.igvAmount), row.currency, row.exchangeRate),
        sign,
      );
      const totalPen = signedMoney(
        toPenAmount(Money.fromString(row.total), row.currency, row.exchangeRate),
        sign,
      );

      if (row.isCreditFiscal) {
        deductiblePurchasesCount += 1;
        validPurchasesIgv = validPurchasesIgv.add(igvPen);
      } else {
        nonDeductiblePurchasesCount += 1;
        nonDeductiblePurchasesIgv = nonDeductiblePurchasesIgv.add(igvPen);
      }

      const docType = row.supplierDocType as CounterpartyDocumentType;
      const docLabel = DOCUMENT_TYPE_LABELS[docType] ?? 'Documento';

      documents.push({
        kind: 'purchase',
        kindLabel: 'Compra',
        issueDate: row.issueDate,
        voucherLabel: formatDocumentDisplay(
          row.voucherType as VoucherType,
          row.series,
          row.correlativo,
        ),
        partyName: row.supplierTradeName?.trim() || row.supplierLegalName,
        partyDocument: `${docLabel} ${row.supplierDocNumber}`,
        baseAmountPen: basePen.toFixed(),
        igvPen: igvPen.toFixed(),
        totalPen: totalPen.toFixed(),
        appliesToBalanceLabel: row.isCreditFiscal ? 'Descuenta IGV' : 'No descuenta IGV',
      });
    }

    documents.sort((a, b) => b.issueDate.localeCompare(a.issueDate));

    const igvCalc = calculateMonthlyIgv({
      salesIgvPen: salesIgv.toFixed(),
      purchasesValidIgvPen: validPurchasesIgv.toFixed(),
      purchasesNonDeductibleIgvPen: nonDeductiblePurchasesIgv.toFixed(),
    });

    return {
      ...header,
      reportType: 'igv-monthly',
      hasData: saleRows.length > 0 || purchaseRows.length > 0,
      salesCount: saleRows.length,
      deductiblePurchasesCount,
      nonDeductiblePurchasesCount,
      ...igvCalc,
      documents,
    };
  }

  private async buildRentAdvance(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    taxRegime: string,
    header: Omit<
      RentAdvanceReport,
      | 'reportType'
      | 'hasData'
      | 'taxRegimeLabel'
      | 'fiscalYear'
      | 'uitValuePen'
      | 'uitLegalReference'
      | 'uitLimit'
      | 'thresholdPen'
      | 'annualNetIncomePen'
      | 'periodNetIncomePen'
      | 'salesCount'
      | 'exceedsLimit'
      | 'appliedRate'
      | 'appliedRatePercent'
      | 'advancePaymentPen'
      | 'tier'
      | 'legalNote'
    >,
  ): Promise<RentAdvanceReport> {
    const thresholdRows = await tx
      .select({
        kind: legalThresholds.kind,
        amount: legalThresholds.amount,
        currency: legalThresholds.currency,
        validFrom: legalThresholds.validFrom,
        validTo: legalThresholds.validTo,
        legalReference: legalThresholds.legalReference,
      })
      .from(legalThresholds)
      .where(eq(legalThresholds.kind, 'uit'));

    const uitRules: LegalThresholdRuleInput[] = thresholdRows.map((row) => ({
      kind: row.kind,
      amount: row.amount,
      currency: row.currency.trim() as Currency,
      validFrom: row.validFrom,
      validTo: row.validTo,
      legalReference: row.legalReference,
    }));

    const activeUit = resolveActiveUit(uitRules, header.to);
    const fiscalYear = Number(header.to.slice(0, 4));
    const yearStart = `${String(fiscalYear).padStart(4, '0')}-01-01`;

    const yearSales = await tx
      .select({
        voucherType: sales.voucherType,
        issueDate: sales.issueDate,
        currency: sales.currency,
        exchangeRate: sales.exchangeRate,
        subtotal: sales.subtotal,
        discountAmount: sales.discountAmount,
      })
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.status, 'confirmed'),
          gte(sales.issueDate, yearStart),
          lte(sales.issueDate, header.to),
        ),
      );

    let annualNet = Money.zero();
    let periodNet = Money.zero();
    let periodSalesCount = 0;

    for (const s of yearSales) {
      const sign = documentSign(s.voucherType as VoucherType);
      const netOrig = Money.fromString(s.subtotal).sub(Money.fromString(s.discountAmount));
      const netPen = signedMoney(toPenAmount(netOrig, s.currency, s.exchangeRate), sign);
      annualNet = annualNet.add(netPen);
      if (s.issueDate >= header.from && s.issueDate <= header.to) {
        periodNet = periodNet.add(netPen);
        periodSalesCount += 1;
      }
    }

    const rmt = calculateRmtRentAdvance({
      periodNetIncomePen: periodNet.toFixed(),
      annualNetIncomePen: annualNet.toFixed(),
      uitValuePen: activeUit.amountPen,
      uitLimit: RMT_REDUCED_RATE_UIT_LIMIT,
    });

    const legalNote = rmt.exceedsLimit
      ? `Tus ventas acumuladas de ${fiscalYear} superaron el tope de ${rmt.uitLimit} UIT; aplica 1.5% o el coeficiente del ejercicio anterior (el mayor) según D.L. N.° 1269.`
      : `Tus ventas acumuladas de ${fiscalYear} no superan las ${rmt.uitLimit} UIT; en el Régimen MYPE Tributario corresponde el pago a cuenta de 1% sobre los ingresos netos del periodo (D.L. N.° 1269).`;

    return {
      ...header,
      reportType: 'rent-advance',
      hasData: periodSalesCount > 0 || annualNet.isPositive(),
      taxRegimeLabel: TAX_REGIME_LABELS[taxRegime] ?? 'Régimen MYPE Tributario',
      fiscalYear,
      uitValuePen: rmt.uitValuePen,
      uitLegalReference: activeUit.legalReference,
      uitLimit: rmt.uitLimit,
      thresholdPen: rmt.thresholdPen,
      annualNetIncomePen: rmt.annualNetIncomePen,
      periodNetIncomePen: rmt.periodNetIncomePen,
      salesCount: periodSalesCount,
      exceedsLimit: rmt.exceedsLimit,
      appliedRate: rmt.appliedRate,
      appliedRatePercent: rmt.appliedRatePercent,
      advancePaymentPen: rmt.advancePaymentPen,
      tier: rmt.tier,
      legalNote,
    };
  }

  private async buildIncomeStatement(
    tx: Parameters<Parameters<typeof withOrganization>[2]>[0],
    organizationId: string,
    header: Omit<
      IncomeStatementReport,
      | 'reportType'
      | 'hasData'
      | 'salesCount'
      | 'purchasesCount'
      | 'expensesCount'
      | 'salesNetPen'
      | 'purchasesNetPen'
      | 'grossMarginPen'
      | 'operatingExpensesPen'
      | 'netResultPen'
      | 'resultStatus'
      | 'expenseItems'
    >,
  ): Promise<IncomeStatementReport> {
    const saleRows = await tx
      .select({
        voucherType: sales.voucherType,
        currency: sales.currency,
        exchangeRate: sales.exchangeRate,
        subtotal: sales.subtotal,
        discountAmount: sales.discountAmount,
      })
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.status, 'confirmed'),
          gte(sales.issueDate, header.from),
          lte(sales.issueDate, header.to),
        ),
      );

    const purchaseRows = await tx
      .select({
        voucherType: purchases.voucherType,
        currency: purchases.currency,
        exchangeRate: purchases.exchangeRate,
        subtotal: purchases.subtotal,
        discountAmount: purchases.discountAmount,
      })
      .from(purchases)
      .where(
        and(
          eq(purchases.organizationId, organizationId),
          eq(purchases.status, 'confirmed'),
          gte(purchases.issueDate, header.from),
          lte(purchases.issueDate, header.to),
        ),
      );

    const directOutflows = await tx
      .select({
        id: ledgerEntries.id,
        businessDate: ledgerEntries.businessDate,
        amount: ledgerEntries.amount,
        currency: ledgerEntries.currency,
        sourceType: ledgerEntries.sourceType,
        note: ledgerEntries.note,
        accountName: accounts.name,
      })
      .from(ledgerEntries)
      .innerJoin(accounts, eq(ledgerEntries.accountId, accounts.id))
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          eq(ledgerEntries.direction, 'out'),
          inArray(ledgerEntries.sourceType, ['manual', 'adjustment']),
          gte(ledgerEntries.businessDate, header.from),
          lte(ledgerEntries.businessDate, header.to),
        ),
      )
      .orderBy(desc(ledgerEntries.businessDate), desc(ledgerEntries.occurredAt));

    let salesNet = Money.zero();
    for (const s of saleRows) {
      const sign = documentSign(s.voucherType as VoucherType);
      const netOrig = Money.fromString(s.subtotal).sub(Money.fromString(s.discountAmount));
      salesNet = salesNet.add(signedMoney(toPenAmount(netOrig, s.currency, s.exchangeRate), sign));
    }

    let purchasesNet = Money.zero();
    for (const p of purchaseRows) {
      const sign = documentSign(p.voucherType as VoucherType);
      const netOrig = Money.fromString(p.subtotal).sub(Money.fromString(p.discountAmount));
      purchasesNet = purchasesNet.add(
        signedMoney(toPenAmount(netOrig, p.currency, p.exchangeRate), sign),
      );
    }

    let operatingExpenses = Money.zero();
    const expenseItems = directOutflows
      .filter((e) => e.currency === 'PEN')
      .map((e) => {
        const amt = Money.fromString(e.amount);
        operatingExpenses = operatingExpenses.add(amt);
        const descText =
          sanitizeHumanNote(e.note) ||
          LEDGER_SOURCE_LABELS[e.sourceType as LedgerSourceType] ||
          'Salida directa';
        return {
          id: e.id,
          businessDate: e.businessDate,
          accountName: e.accountName,
          description: descText,
          amountPen: amt.toFixed(),
        };
      });

    const calc = calculateSimplifiedIncomeStatement({
      salesNetPen: salesNet.toFixed(),
      purchasesNetPen: purchasesNet.toFixed(),
      operatingExpensesPen: operatingExpenses.toFixed(),
    });

    return {
      ...header,
      reportType: 'income-statement',
      hasData: saleRows.length > 0 || purchaseRows.length > 0 || expenseItems.length > 0,
      salesCount: saleRows.length,
      purchasesCount: purchaseRows.length,
      expensesCount: expenseItems.length,
      ...calc,
      expenseItems,
    };
  }
}
