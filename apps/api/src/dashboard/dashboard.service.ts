import type {
  DashboardBanksCard,
  DashboardCashCard,
  DashboardMovementAction,
  DashboardMovementItem,
  DashboardPayablesCard,
  DashboardReceivablesCard,
  DashboardSalesTodayCard,
  DashboardTodayResponse,
  ListDashboardMovementsQuery,
  ListDashboardMovementsResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  cashSessions,
  counterparties,
  ledgerEntries,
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
  addDaysIsoDate,
  businessDate,
  type Currency,
  convertToPenStrict,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  type LedgerDirection,
  type LedgerSourceType,
  Money,
  type PaymentMethod,
  SUNAT_VOUCHER_TYPES,
  type VoucherType,
} from '@gestion-comercial/domain';
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { DatabaseService } from '../db/database.service.js';

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const UUID_EXACT_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  cash_box: 'Caja',
  bank: 'Banco',
  wallet: 'Yape o Plin',
  card: 'Tarjeta',
};

const SOURCE_LABELS: Record<LedgerSourceType, string> = {
  payment: 'Cobro o pago',
  cash_session: 'Apertura o cierre de caja',
  adjustment: 'Diferencia de caja',
  manual: 'Ingreso o salida directa',
};

const BANK_KIND_ORDER: Record<AccountKind, number> = {
  bank: 0,
  wallet: 1,
  card: 2,
  cash_box: 3,
};

interface DerivedAccountBalance {
  id: string;
  kind: AccountKind;
  name: string;
  currency: Currency;
  balance: Money;
}

interface ObligationAggregationRow {
  kind: 'receivable' | 'payable';
  dueDate: string;
  expectedAmount: string;
  paidAmount: string;
  status: 'pending' | 'partial' | 'settled';
  currency: string;
  exchangeRate: string | null;
}

function toPenAmount(amount: Money, currency: string, exchangeRate: string | null): Money {
  return convertToPenStrict(amount, currency, exchangeRate);
}

function sanitizeHumanNote(raw: string | null | undefined): string {
  if (!raw) {
    return '';
  }
  return raw
    .replace(UUID_PATTERN, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function decodeCursor(raw?: string): { occurredAt: Date; id: string } | null {
  if (!raw) {
    return null;
  }
  const separator = raw.lastIndexOf('|');
  if (separator <= 0) {
    return null;
  }
  const occurredRaw = raw.slice(0, separator);
  const id = raw.slice(separator + 1);
  const occurredAt = new Date(occurredRaw);
  if (Number.isNaN(occurredAt.getTime()) || !UUID_EXACT_PATTERN.test(id)) {
    return null;
  }
  return { occurredAt, id };
}

function summarizeObligations(
  rows: ObligationAggregationRow[],
  today: string,
  tomorrow: string,
): {
  hasRecords: boolean;
  totalPen: string | null;
  pendingCount: number;
  overdueCount: number;
  dueTomorrowCount: number;
} {
  if (rows.length === 0) {
    return {
      hasRecords: false,
      totalPen: null,
      pendingCount: 0,
      overdueCount: 0,
      dueTomorrowCount: 0,
    };
  }

  let totalPen = Money.zero();
  let pendingCount = 0;
  let overdueCount = 0;
  let dueTomorrowCount = 0;

  for (const row of rows) {
    if (row.status === 'settled') {
      continue;
    }
    const remainingDoc = Money.fromString(row.expectedAmount).sub(Money.fromString(row.paidAmount));
    if (!remainingDoc.gt(Money.zero())) {
      continue;
    }
    pendingCount += 1;
    totalPen = totalPen.add(toPenAmount(remainingDoc, row.currency, row.exchangeRate));
    if (row.dueDate < today) {
      overdueCount += 1;
    }
    if (row.dueDate === tomorrow) {
      dueTomorrowCount += 1;
    }
  }

  return {
    hasRecords: true,
    totalPen: totalPen.toFixed(),
    pendingCount,
    overdueCount,
    dueTomorrowCount,
  };
}

@Injectable()
export class DashboardService {
  constructor(@Inject(DatabaseService) private readonly db: DatabaseService) {}

  async getToday(tenant: TenantContext): Promise<DashboardTodayResponse> {
    return withOrganization(this.db.db, tenant.organizationId, async (tx) => {
      const now = new Date();
      const asOf = now.toISOString();
      const today = businessDate(now);
      const tomorrow = addDaysIsoDate(today, 1);

      const accountRows = await tx
        .select({
          id: accounts.id,
          kind: accounts.kind,
          name: accounts.name,
          currency: accounts.currency,
          openingBalance: accounts.openingBalance,
        })
        .from(accounts)
        .where(
          and(eq(accounts.organizationId, tenant.organizationId), eq(accounts.isActive, true)),
        );

      const ledgerSums = await tx
        .select({
          accountId: ledgerEntries.accountId,
          totalIn: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'in' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
          totalOut: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'out' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
        })
        .from(ledgerEntries)
        .where(eq(ledgerEntries.organizationId, tenant.organizationId))
        .groupBy(ledgerEntries.accountId);

      const openSessions = await tx
        .select({
          id: cashSessions.id,
          accountId: cashSessions.accountId,
          openedAt: cashSessions.openedAt,
          openingAmount: cashSessions.openingAmount,
        })
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.organizationId, tenant.organizationId),
            eq(cashSessions.status, 'open'),
          ),
        )
        .orderBy(desc(cashSessions.openedAt))
        .limit(1);

      const obligationPresence = await tx
        .select({ kind: paymentObligations.kind })
        .from(paymentObligations)
        .where(eq(paymentObligations.organizationId, tenant.organizationId))
        .groupBy(paymentObligations.kind);

      const obligationRows = await tx
        .select({
          id: paymentObligations.id,
          kind: paymentObligations.kind,
          saleId: paymentObligations.saleId,
          dueDate: paymentObligations.dueDate,
          expectedAmount: paymentObligations.expectedAmount,
          status: paymentObligations.status,
          saleStatus: sales.status,
          saleCurrency: sales.currency,
          saleExchangeRate: sales.exchangeRate,
          purchaseStatus: purchases.status,
          purchaseCurrency: purchases.currency,
          purchaseExchangeRate: purchases.exchangeRate,
          paidAmount: sql<string>`COALESCE(SUM(CASE WHEN ${payments.status} = 'settled' THEN ${paymentAllocations.allocatedAmount} ELSE 0 END), 0)`,
        })
        .from(paymentObligations)
        .leftJoin(sales, eq(paymentObligations.saleId, sales.id))
        .leftJoin(purchases, eq(paymentObligations.purchaseId, purchases.id))
        .leftJoin(paymentAllocations, eq(paymentAllocations.obligationId, paymentObligations.id))
        .leftJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            ne(paymentObligations.status, 'settled'),
          ),
        )
        .groupBy(
          paymentObligations.id,
          sales.status,
          sales.currency,
          sales.exchangeRate,
          purchases.status,
          purchases.currency,
          purchases.exchangeRate,
        );

      const todayConfirmedSales = await tx
        .select({
          id: sales.id,
          total: sales.total,
          currency: sales.currency,
          exchangeRate: sales.exchangeRate,
        })
        .from(sales)
        .where(
          and(
            eq(sales.organizationId, tenant.organizationId),
            eq(sales.status, 'confirmed'),
            eq(sales.issueDate, today),
          ),
        );

      const [anyConfirmedSale] = await tx
        .select({ id: sales.id })
        .from(sales)
        .where(and(eq(sales.organizationId, tenant.organizationId), eq(sales.status, 'confirmed')))
        .limit(1);

      const orphanConfirmedSales = await tx
        .select({
          issueDate: sales.issueDate,
          total: sales.total,
          currency: sales.currency,
          exchangeRate: sales.exchangeRate,
        })
        .from(sales)
        .where(
          and(
            eq(sales.organizationId, tenant.organizationId),
            eq(sales.status, 'confirmed'),
            sql`NOT EXISTS (SELECT 1 FROM ${paymentObligations} WHERE ${paymentObligations.saleId} = ${sales.id})`,
          ),
        );

      const ledgerMap = new Map(
        ledgerSums.map((row) => [
          row.accountId,
          {
            totalIn: Money.fromString(row.totalIn),
            totalOut: Money.fromString(row.totalOut),
          },
        ]),
      );

      const derivedAccounts: DerivedAccountBalance[] = accountRows.map((account) => {
        const totals = ledgerMap.get(account.id);
        const balance = Money.fromString(account.openingBalance)
          .add(totals?.totalIn ?? Money.zero())
          .sub(totals?.totalOut ?? Money.zero());
        return {
          id: account.id,
          kind: account.kind,
          name: account.name,
          currency: account.currency as Currency,
          balance,
        };
      });

      const cashBoxes = derivedAccounts.filter((account) => account.kind === 'cash_box');
      const openSession = openSessions[0] ?? null;
      const primaryCashBox = cashBoxes[0];
      let cash: DashboardCashCard;

      const penCashBoxes = cashBoxes.filter((box) => box.currency === 'PEN');
      const usdCashBoxes = cashBoxes.filter((box) => box.currency === 'USD');

      const sumCashBoxes = (boxes: typeof cashBoxes): Money =>
        boxes.reduce((acc, box) => acc.add(box.balance), Money.zero());

      if (openSession) {
        const openAccount =
          derivedAccounts.find((account) => account.id === openSession.accountId) ?? null;
        const openCurrency: Currency = openAccount?.currency === 'USD' ? 'USD' : 'PEN';
        const [sessionTotals] = await tx
          .select({
            totalIn: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'in' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
            totalOut: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'out' THEN ${ledgerEntries.amount} ELSE 0 END), 0)`,
          })
          .from(ledgerEntries)
          .where(
            and(
              eq(ledgerEntries.organizationId, tenant.organizationId),
              eq(ledgerEntries.accountId, openSession.accountId),
              gte(ledgerEntries.occurredAt, openSession.openedAt),
              ne(ledgerEntries.sourceType, 'cash_session'),
            ),
          );
        const expectedAmount = Money.fromString(openSession.openingAmount)
          .add(Money.fromString(sessionTotals?.totalIn ?? '0.00'))
          .sub(Money.fromString(sessionTotals?.totalOut ?? '0.00'));
        const otherPenBoxes = penCashBoxes.filter((box) => box.id !== openSession.accountId);
        const otherUsdBoxes = usdCashBoxes.filter((box) => box.id !== openSession.accountId);
        cash = {
          hasCashBox: true,
          status: 'open',
          accountId: openSession.accountId,
          accountName: openAccount?.name ?? ACCOUNT_KIND_LABELS.cash_box,
          sessionId: openSession.id,
          openedAt: openSession.openedAt.toISOString(),
          amountPen:
            openCurrency === 'PEN'
              ? expectedAmount.add(sumCashBoxes(otherPenBoxes)).toFixed()
              : otherPenBoxes.length > 0
                ? sumCashBoxes(otherPenBoxes).toFixed()
                : null,
          amountUsd:
            openCurrency === 'USD'
              ? expectedAmount.add(sumCashBoxes(otherUsdBoxes)).toFixed()
              : otherUsdBoxes.length > 0
                ? sumCashBoxes(otherUsdBoxes).toFixed()
                : null,
        };
      } else if (primaryCashBox) {
        cash = {
          hasCashBox: true,
          status: 'closed',
          accountId: primaryCashBox.id,
          accountName: primaryCashBox.name,
          sessionId: null,
          openedAt: null,
          amountPen: penCashBoxes.length > 0 ? sumCashBoxes(penCashBoxes).toFixed() : null,
          amountUsd: usdCashBoxes.length > 0 ? sumCashBoxes(usdCashBoxes).toFixed() : null,
        };
      } else {
        cash = {
          hasCashBox: false,
          status: 'no_cash_box',
          accountId: null,
          accountName: null,
          sessionId: null,
          openedAt: null,
          amountPen: null,
          amountUsd: null,
        };
      }

      const bankAccounts = derivedAccounts
        .filter((account) => account.kind !== 'cash_box')
        .sort((a, b) => {
          const orderDiff = BANK_KIND_ORDER[a.kind] - BANK_KIND_ORDER[b.kind];
          return orderDiff !== 0 ? orderDiff : a.name.localeCompare(b.name, 'es');
        });

      const penBankAccounts = bankAccounts.filter((account) => account.currency === 'PEN');
      const usdBankAccounts = bankAccounts.filter((account) => account.currency === 'USD');

      const banks: DashboardBanksCard = {
        hasAccounts: bankAccounts.length > 0,
        totalPen:
          penBankAccounts.length > 0
            ? penBankAccounts.reduce((acc, item) => acc.add(item.balance), Money.zero()).toFixed()
            : null,
        totalUsd:
          usdBankAccounts.length > 0
            ? usdBankAccounts.reduce((acc, item) => acc.add(item.balance), Money.zero()).toFixed()
            : null,
        accounts: bankAccounts.map((account) => ({
          id: account.id,
          name: account.name,
          kind: account.kind,
          currency: account.currency,
          balance: account.balance.toFixed(),
        })),
      };

      const activeObligations: ObligationAggregationRow[] = obligationRows
        .filter((row) => row.saleStatus !== 'voided' && row.purchaseStatus !== 'voided')
        .map((row) => ({
          kind: row.kind,
          dueDate: row.dueDate,
          expectedAmount: row.expectedAmount,
          paidAmount: row.paidAmount,
          status: row.status,
          currency: row.saleCurrency ?? row.purchaseCurrency ?? 'PEN',
          exchangeRate: row.saleExchangeRate ?? row.purchaseExchangeRate ?? null,
        }));

      for (const sale of orphanConfirmedSales) {
        activeObligations.push({
          kind: 'receivable',
          dueDate: sale.issueDate,
          expectedAmount: sale.total,
          paidAmount: '0.00',
          status: 'pending',
          currency: sale.currency,
          exchangeRate: sale.exchangeRate,
        });
      }

      const obligationKindsPresent = new Set(obligationPresence.map((row) => row.kind));
      const receivableSummary = summarizeObligations(
        activeObligations.filter((row) => row.kind === 'receivable'),
        today,
        tomorrow,
      );
      const payableSummary = summarizeObligations(
        activeObligations.filter((row) => row.kind === 'payable'),
        today,
        tomorrow,
      );

      const hasReceivablesHistory =
        receivableSummary.hasRecords || obligationKindsPresent.has('receivable');
      const hasPayablesHistory = payableSummary.hasRecords || obligationKindsPresent.has('payable');

      const receivables: DashboardReceivablesCard = {
        hasRecords: hasReceivablesHistory,
        totalPen: hasReceivablesHistory ? (receivableSummary.totalPen ?? '0.00') : null,
        pendingCount: receivableSummary.pendingCount,
        overdueCount: receivableSummary.overdueCount,
      };

      const payables: DashboardPayablesCard = {
        hasRecords: hasPayablesHistory,
        totalPen: hasPayablesHistory ? (payableSummary.totalPen ?? '0.00') : null,
        pendingCount: payableSummary.pendingCount,
        overdueCount: payableSummary.overdueCount,
        dueTomorrowCount: payableSummary.dueTomorrowCount,
      };

      const hasAnyConfirmedSales = anyConfirmedSale !== undefined;
      let salesTotalPen = Money.zero();
      for (const sale of todayConfirmedSales) {
        salesTotalPen = salesTotalPen.add(
          toPenAmount(Money.fromString(sale.total), sale.currency, sale.exchangeRate),
        );
      }

      const salesToday: DashboardSalesTodayCard = {
        hasRecords: hasAnyConfirmedSales,
        totalPen: hasAnyConfirmedSales ? salesTotalPen.toFixed() : null,
        count: todayConfirmedSales.length,
      };

      return {
        asOf,
        businessDate: today,
        cash,
        banks,
        receivables,
        payables,
        salesToday,
      };
    });
  }

  async listMovements(
    tenant: TenantContext,
    query: ListDashboardMovementsQuery,
  ): Promise<ListDashboardMovementsResponse> {
    return withOrganization(this.db.db, tenant.organizationId, async (tx) => {
      const asOf = new Date().toISOString();
      const limit = query.limit ?? 20;
      const isPageMode = query.page !== undefined;
      const cursor = isPageMode ? null : decodeCursor(query.cursor);

      const baseConditions = [eq(ledgerEntries.organizationId, tenant.organizationId)];
      if (query.businessDate) {
        baseConditions.push(eq(ledgerEntries.businessDate, query.businessDate));
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(ledgerEntries)
        .where(and(...baseConditions));
      const totalCount = countRow?.count ?? 0;

      const conditions = [...baseConditions];
      if (cursor) {
        const cursorCond = or(
          lt(ledgerEntries.occurredAt, cursor.occurredAt),
          and(eq(ledgerEntries.occurredAt, cursor.occurredAt), lt(ledgerEntries.id, cursor.id)),
        );
        if (cursorCond) {
          conditions.push(cursorCond);
        }
      }

      const baseQuery = tx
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
          sourceCashSessionId: ledgerEntries.sourceCashSessionId,
          sourceAdjustmentId: ledgerEntries.sourceAdjustmentId,
          note: ledgerEntries.note,
          createdBy: ledgerEntries.createdBy,
        })
        .from(ledgerEntries)
        .where(and(...conditions))
        .orderBy(desc(ledgerEntries.occurredAt), desc(ledgerEntries.id))
        .limit(limit + 1);

      const rows =
        query.page !== undefined
          ? await baseQuery.offset((query.page - 1) * limit)
          : await baseQuery;

      const hasMore = rows.length > limit;
      const slice = hasMore ? rows.slice(0, limit) : rows;
      const last = slice[slice.length - 1];
      const nextCursor = hasMore && last ? `${last.occurredAt.toISOString()}|${last.id}` : null;

      if (slice.length === 0) {
        return {
          asOf,
          items: [],
          nextCursor: null,
          totalCount,
        };
      }

      const accountIds = [...new Set(slice.map((row) => row.accountId))];
      const actorIds = [...new Set(slice.map((row) => row.createdBy))];
      const paymentIds = [
        ...new Set(
          slice
            .map((row) => row.sourcePaymentId)
            .filter((value): value is string => value !== null),
        ),
      ];

      const accountRows = await tx
        .select({
          id: accounts.id,
          name: accounts.name,
          kind: accounts.kind,
        })
        .from(accounts)
        .where(inArray(accounts.id, accountIds));

      const actorRows = await tx
        .select({
          id: user.id,
          name: user.name,
        })
        .from(user)
        .where(inArray(user.id, actorIds));

      const methodConfigs = await tx
        .select({
          method: paymentMethodConfigs.method,
          labelOverride: paymentMethodConfigs.labelOverride,
        })
        .from(paymentMethodConfigs)
        .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId));

      const paymentRows =
        paymentIds.length > 0
          ? await tx
              .select({
                id: payments.id,
                kind: payments.kind,
                method: payments.method,
                status: payments.status,
                saleId: payments.saleId,
                purchaseId: payments.purchaseId,
                counterpartyId: payments.counterpartyId,
                saleVoucherType: sales.voucherType,
                saleSeries: sales.series,
                saleCorrelativo: sales.correlativo,
                purchaseVoucherType: purchases.voucherType,
                purchaseSeries: purchases.series,
                purchaseCorrelativo: purchases.correlativo,
                saleCounterpartyName: sql<
                  string | null
                >`(SELECT COALESCE(${counterparties.tradeName}, ${counterparties.legalName}) FROM ${counterparties} WHERE ${counterparties.id} = ${sales.counterpartyId})`,
                purchaseCounterpartyName: sql<
                  string | null
                >`(SELECT COALESCE(${counterparties.tradeName}, ${counterparties.legalName}) FROM ${counterparties} WHERE ${counterparties.id} = ${purchases.supplierId})`,
                batchCounterpartyName: sql<
                  string | null
                >`(SELECT COALESCE(${counterparties.tradeName}, ${counterparties.legalName}) FROM ${counterparties} WHERE ${counterparties.id} = ${payments.counterpartyId})`,
              })
              .from(payments)
              .leftJoin(sales, eq(payments.saleId, sales.id))
              .leftJoin(purchases, eq(payments.purchaseId, purchases.id))
              .where(inArray(payments.id, paymentIds))
          : [];

      const accountMap = new Map(accountRows.map((row) => [row.id, row]));
      const actorMap = new Map(actorRows.map((row) => [row.id, row.name]));
      const methodOverrideMap = new Map(
        methodConfigs.map((row) => [row.method, row.labelOverride]),
      );
      const paymentMap = new Map(paymentRows.map((row) => [row.id, row]));

      const items: DashboardMovementItem[] = slice.map((row) => {
        const account = accountMap.get(row.accountId);
        const accountName = account?.name ?? ACCOUNT_KIND_LABELS.cash_box;
        const actorName = actorMap.get(row.createdBy) ?? 'Equipo del negocio';
        const linkedPayment = row.sourcePaymentId ? paymentMap.get(row.sourcePaymentId) : undefined;

        const methodLabel = linkedPayment
          ? getEffectivePaymentMethodLabel(
              linkedPayment.method as PaymentMethod,
              methodOverrideMap.get(linkedPayment.method) ?? null,
            )
          : ACCOUNT_KIND_LABELS[(account?.kind ?? 'cash_box') as AccountKind];

        let action: DashboardMovementAction;
        if (row.sourceType === 'adjustment' || row.sourceAdjustmentId) {
          action = 'adjusted';
        } else if (row.direction === 'in' && linkedPayment?.kind === 'sale') {
          action = 'collected';
        } else if (row.direction === 'out') {
          action = 'paid_out';
        } else if (row.direction === 'in' && row.sourceType === 'payment') {
          action = 'collected';
        } else {
          action = 'moved';
        }

        let summary = sanitizeHumanNote(row.note);
        let href = `/movimientos?cuenta=${encodeURIComponent(row.accountId)}`;

        if (linkedPayment?.saleId && linkedPayment.saleSeries && linkedPayment.saleCorrelativo) {
          const docLabel =
            SUNAT_VOUCHER_TYPES[(linkedPayment.saleVoucherType ?? '03') as VoucherType]?.label ??
            'Comprobante';
          const docCode = formatVoucherId(linkedPayment.saleSeries, linkedPayment.saleCorrelativo);
          const customer = linkedPayment.saleCounterpartyName ?? 'Cliente';
          const prefix =
            row.direction === 'out' || linkedPayment.status === 'reversed'
              ? 'Reversión de cobro'
              : `${docLabel} ${docCode}`;
          summary = `${prefix} · ${customer}`;
          href = `/ventas/${linkedPayment.saleId}`;
        } else if (
          linkedPayment?.purchaseId &&
          linkedPayment.purchaseSeries &&
          linkedPayment.purchaseCorrelativo
        ) {
          const docLabel =
            SUNAT_VOUCHER_TYPES[(linkedPayment.purchaseVoucherType ?? '01') as VoucherType]
              ?.label ?? 'Comprobante';
          const docCode = formatVoucherId(
            linkedPayment.purchaseSeries,
            linkedPayment.purchaseCorrelativo,
          );
          const supplier = linkedPayment.purchaseCounterpartyName ?? 'Proveedor';
          const prefix =
            row.direction === 'in' || linkedPayment.status === 'reversed'
              ? 'Reversión de pago'
              : `${docLabel} ${docCode}`;
          summary = `${prefix} · ${supplier}`;
          href = `/compras/${linkedPayment.purchaseId}`;
        } else if (linkedPayment?.counterpartyId && linkedPayment.batchCounterpartyName) {
          const isRev =
            linkedPayment.status === 'reversed' ||
            (linkedPayment.kind === 'sale' && row.direction === 'out') ||
            (linkedPayment.kind === 'purchase' && row.direction === 'in');
          const prefix =
            linkedPayment.kind === 'sale'
              ? isRev
                ? 'Reversión de cobro múltiple'
                : 'Cobro múltiple'
              : isRev
                ? 'Reversión de pago múltiple'
                : 'Pago múltiple';
          summary = `${prefix} · ${linkedPayment.batchCounterpartyName}`;
          href = linkedPayment.kind === 'sale' ? '/por-cobrar' : '/por-pagar';
        } else if (row.sourceCashSessionId) {
          href = '/caja';
          if (!summary) {
            summary = `${SOURCE_LABELS.cash_session} · ${accountName}`;
          }
        } else if (!summary) {
          summary = `${SOURCE_LABELS[row.sourceType] ?? SOURCE_LABELS.manual} · ${accountName}`;
        }

        return {
          id: row.id,
          occurredAt: row.occurredAt.toISOString(),
          businessDate: row.businessDate,
          actorName,
          direction: row.direction as LedgerDirection,
          action,
          amount: Money.fromString(row.amount).toFixed(),
          currency: row.currency as Currency,
          accountName,
          methodLabel,
          summary,
          href,
        };
      });

      return {
        asOf,
        items,
        nextCursor,
        totalCount,
      };
    });
  }
}
