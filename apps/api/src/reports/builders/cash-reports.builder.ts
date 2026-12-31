import type { CashFlowReport, CashTodayReport } from '@gestion-comercial/contract';
import {
  accounts,
  cashSessions,
  ledgerEntries,
  type OrganizationTx,
  paymentMethodConfigs,
  payments,
  purchases,
  sales,
  user,
} from '@gestion-comercial/db';
import {
  type AccountKind,
  type Currency,
  type LedgerDirection,
  type LedgerSourceType,
  limaDayEndUtc,
  limaDayStartUtc,
  Money,
  type VoucherType,
} from '@gestion-comercial/domain';
import { and, asc, desc, eq, gte, inArray, lt, lte, ne, or, sql } from 'drizzle-orm';
import {
  ACCOUNT_KIND_LABELS,
  formatDocumentDisplay,
  LEDGER_DIRECTION_LABELS,
  LEDGER_SOURCE_LABELS,
  sanitizeHumanNote,
} from '../reports-labels.js';
import { getEffectiveMethodLabel } from './shared.js';

const CASH_FLOW_MOVEMENTS_LIMIT = 500;

export type CashTodayHeader = Omit<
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
>;

export type CashFlowHeader = Omit<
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
  | 'movementsTruncated'
  | 'totalMovementsCount'
>;

interface LinkedPaymentInfo {
  id: string;
  method: string;
  status: string;
  saleVoucherType: string | null;
  saleSeries: string | null;
  saleCorrelativo: number | null;
  saleInternalNumber: number | null;
  purchaseVoucherType: string | null;
  purchaseSeries: string | null;
  purchaseCorrelativo: number | null;
}

async function loadLinkedPayments(
  tx: OrganizationTx,
  paymentIds: string[],
): Promise<Map<string, LinkedPaymentInfo>> {
  if (paymentIds.length === 0) {
    return new Map();
  }
  const rows = await tx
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
    .where(inArray(payments.id, paymentIds));
  return new Map(rows.map((p) => [p.id, p]));
}

async function loadMethodOverrides(
  tx: OrganizationTx,
  organizationId: string,
): Promise<Map<string, string | null>> {
  const configs = await tx
    .select({
      method: paymentMethodConfigs.method,
      labelOverride: paymentMethodConfigs.labelOverride,
    })
    .from(paymentMethodConfigs)
    .where(eq(paymentMethodConfigs.organizationId, organizationId));
  return new Map(configs.map((c) => [c.method, c.labelOverride]));
}

async function loadUserNames(tx: OrganizationTx, userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) {
    return new Map();
  }
  const rows = await tx
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(inArray(user.id, userIds));
  return new Map(rows.map((u) => [u.id, u.name]));
}

function formatCashMovementDescription(
  entry: { note: string | null; direction: string; sourceType: string },
  linkedPayment: LinkedPaymentInfo | undefined,
  purchasePrefix: 'Pago de compra' | 'Pago',
): string {
  if (linkedPayment?.saleVoucherType) {
    const docLabel = formatDocumentDisplay(
      linkedPayment.saleVoucherType as VoucherType,
      linkedPayment.saleSeries,
      linkedPayment.saleCorrelativo,
      linkedPayment.saleInternalNumber ?? undefined,
    );
    return linkedPayment.status === 'reversed' || entry.direction === 'out'
      ? `Reversión de cobro · ${docLabel}`
      : `Cobro · ${docLabel}`;
  }
  if (linkedPayment?.purchaseVoucherType) {
    const docLabel = formatDocumentDisplay(
      linkedPayment.purchaseVoucherType as VoucherType,
      linkedPayment.purchaseSeries,
      linkedPayment.purchaseCorrelativo,
    );
    return linkedPayment.status === 'reversed' || entry.direction === 'in'
      ? `Reversión de pago · ${docLabel}`
      : `${purchasePrefix} · ${docLabel}`;
  }
  const cleaned = sanitizeHumanNote(entry.note);
  if (cleaned) {
    return cleaned;
  }
  return LEDGER_SOURCE_LABELS[entry.sourceType as LedgerSourceType] ?? 'Movimiento';
}

export async function buildCashTodayReport(
  tx: OrganizationTx,
  organizationId: string,
  header: CashTodayHeader,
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

  const cashBalanceSums = await tx
    .select({
      accountId: ledgerEntries.accountId,
      direction: ledgerEntries.direction,
      total: sql<string>`COALESCE(SUM(${ledgerEntries.amount}), 0)`,
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.organizationId, organizationId),
        inArray(ledgerEntries.accountId, cashAccountIds),
        lte(ledgerEntries.businessDate, header.to),
      ),
    )
    .groupBy(ledgerEntries.accountId, ledgerEntries.direction);

  const openSessionExpectedById = new Map<string, string>();
  const openSessions = sessionRows.filter((s) => s.status === 'open');
  if (openSessions.length > 0) {
    const openSessionIds = openSessions.map((s) => s.id);
    const openTotals = await tx
      .select({
        sessionId: cashSessions.id,
        totalIn: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'in' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
        totalOut: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'out' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
      })
      .from(cashSessions)
      .leftJoin(
        ledgerEntries,
        and(
          eq(ledgerEntries.organizationId, cashSessions.organizationId),
          eq(ledgerEntries.accountId, cashSessions.accountId),
          gte(ledgerEntries.occurredAt, cashSessions.openedAt),
          lte(ledgerEntries.occurredAt, toUtc),
          ne(ledgerEntries.sourceType, 'cash_session'),
        ),
      )
      .where(
        and(
          eq(cashSessions.organizationId, organizationId),
          inArray(cashSessions.id, openSessionIds),
        ),
      )
      .groupBy(cashSessions.id);

    const totalsMap = new Map(openTotals.map((row) => [row.sessionId, row]));
    for (const s of openSessions) {
      const totals = totalsMap.get(s.id);
      const expected = Money.fromString(s.openingAmount)
        .add(Money.fromString(totals?.totalIn ?? '0.00'))
        .sub(Money.fromString(totals?.totalOut ?? '0.00'));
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

  const paymentIds = [
    ...new Set(
      periodEntries.map((e) => e.sourcePaymentId).filter((id): id is string => id !== null),
    ),
  ];

  const [userMap, methodOverrideMap, paymentMap] = await Promise.all([
    loadUserNames(tx, [...userIds]),
    loadMethodOverrides(tx, organizationId),
    loadLinkedPayments(tx, paymentIds),
  ]);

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

  let closingBalancePen = penAccounts.reduce(
    (sum, acc) => sum.add(Money.fromString(acc.openingBalance)),
    Money.zero(),
  );
  let closingBalanceUsd = usdAccounts.reduce(
    (sum, acc) => sum.add(Money.fromString(acc.openingBalance)),
    Money.zero(),
  );
  for (const row of cashBalanceSums) {
    const amt = Money.fromString(row.total);
    const entryCurrency = accountCurrencyMap.get(row.accountId) ?? 'PEN';
    if (entryCurrency === 'USD') {
      closingBalanceUsd =
        row.direction === 'in' ? closingBalanceUsd.add(amt) : closingBalanceUsd.sub(amt);
    } else {
      closingBalancePen =
        row.direction === 'in' ? closingBalancePen.add(amt) : closingBalancePen.sub(amt);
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
    const linkedPayment = entry.sourcePaymentId ? paymentMap.get(entry.sourcePaymentId) : undefined;
    const methodLabel = linkedPayment
      ? getEffectiveMethodLabel(linkedPayment.method, methodOverrideMap)
      : ACCOUNT_KIND_LABELS.cash_box;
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
      description: formatCashMovementDescription(entry, linkedPayment, 'Pago de compra'),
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

export async function buildCashFlowReport(
  tx: OrganizationTx,
  organizationId: string,
  header: CashFlowHeader,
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

  const priorSums = await tx
    .select({
      accountId: ledgerEntries.accountId,
      direction: ledgerEntries.direction,
      total: sql<string>`COALESCE(SUM(${ledgerEntries.amount}), 0)`,
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.organizationId, organizationId),
        lt(ledgerEntries.businessDate, header.from),
      ),
    )
    .groupBy(ledgerEntries.accountId, ledgerEntries.direction);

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

  const totalMovementsCount = periodEntries.length;
  const movementsTruncated = totalMovementsCount > CASH_FLOW_MOVEMENTS_LIMIT;
  const visibleEntries = periodEntries.slice(0, CASH_FLOW_MOVEMENTS_LIMIT);

  const actorIds = [...new Set(visibleEntries.map((e) => e.createdBy))];
  const paymentIds = [
    ...new Set(
      visibleEntries.map((e) => e.sourcePaymentId).filter((id): id is string => id !== null),
    ),
  ];

  const [actorMap, methodOverrideMap, paymentMap] = await Promise.all([
    loadUserNames(tx, actorIds),
    loadMethodOverrides(tx, organizationId),
    loadLinkedPayments(tx, paymentIds),
  ]);

  const priorNetByAccount = new Map<string, Money>();
  for (const row of priorSums) {
    const prev = priorNetByAccount.get(row.accountId) ?? Money.zero();
    const amt = Money.fromString(row.total);
    priorNetByAccount.set(row.accountId, row.direction === 'in' ? prev.add(amt) : prev.sub(amt));
  }

  const periodAggByAccount = new Map<string, { totalIn: Money; totalOut: Money; count: number }>();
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

  const movements = visibleEntries.map((entry) => {
    const account = accountMap.get(entry.accountId);
    const linkedPayment = entry.sourcePaymentId ? paymentMap.get(entry.sourcePaymentId) : undefined;
    const methodLabel = linkedPayment
      ? getEffectiveMethodLabel(linkedPayment.method, methodOverrideMap)
      : ACCOUNT_KIND_LABELS[(account?.kind ?? 'cash_box') as AccountKind];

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
      description: formatCashMovementDescription(entry, linkedPayment, 'Pago'),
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
    movementsTruncated,
    totalMovementsCount,
  };
}
