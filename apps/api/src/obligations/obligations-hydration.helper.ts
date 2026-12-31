import type { ObligationListItem, ObligationPaymentSummary } from '@gestion-comercial/contract';
import {
  accounts,
  counterparties,
  type OrganizationTx,
  type PaymentObligationRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  sales,
  user,
} from '@gestion-comercial/db';
import {
  type CounterpartyDocumentType,
  type Currency,
  convertToPenStrict,
  diffCalendarDays,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  Money,
  type ObligationKind,
  type ObligationStatus,
  type PaymentMethod,
  type PaymentStatus,
  parseExchangeRate,
  type VoucherType,
} from '@gestion-comercial/domain';
import { and, asc, eq, inArray, or } from 'drizzle-orm';
import type { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';

export const DOC_SHORT_LABELS: Record<CounterpartyDocumentType, string> = {
  '1': 'DNI',
  '6': 'RUC',
  '4': 'CE',
  '7': 'Pasaporte',
  '0': 'Sin doc.',
};

export interface HydratedObligationEntry {
  item: ObligationListItem;
  docStatus: 'draft' | 'confirmed' | 'voided';
  docCreatedBy: string | null;
}

export async function hydrateObligationListItems(
  tx: OrganizationTx,
  paymentReceiptsService: PaymentReceiptsService,
  organizationId: string,
  obligationRows: PaymentObligationRow[],
  today: string,
): Promise<HydratedObligationEntry[]> {
  if (obligationRows.length === 0) {
    return [];
  }

  const saleIds = [
    ...new Set(
      obligationRows.map((row) => row.saleId).filter((value): value is string => value !== null),
    ),
  ];
  const purchaseIds = [
    ...new Set(
      obligationRows
        .map((row) => row.purchaseId)
        .filter((value): value is string => value !== null),
    ),
  ];
  const obligationIds = obligationRows.map((row) => row.id);

  const siblingConditions = [];
  if (saleIds.length > 0) {
    siblingConditions.push(inArray(paymentObligations.saleId, saleIds));
  }
  if (purchaseIds.length > 0) {
    siblingConditions.push(inArray(paymentObligations.purchaseId, purchaseIds));
  }

  const [saleRows, purchaseRows, siblingRows, allocationJoined, methodConfigs] = await Promise.all([
    saleIds.length > 0
      ? tx
          .select()
          .from(sales)
          .where(and(eq(sales.organizationId, organizationId), inArray(sales.id, saleIds)))
      : Promise.resolve([]),
    purchaseIds.length > 0
      ? tx
          .select()
          .from(purchases)
          .where(
            and(eq(purchases.organizationId, organizationId), inArray(purchases.id, purchaseIds)),
          )
      : Promise.resolve([]),
    siblingConditions.length > 0
      ? tx
          .select({
            id: paymentObligations.id,
            saleId: paymentObligations.saleId,
            purchaseId: paymentObligations.purchaseId,
            dueDate: paymentObligations.dueDate,
          })
          .from(paymentObligations)
          .where(
            and(eq(paymentObligations.organizationId, organizationId), or(...siblingConditions)),
          )
          .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id))
      : Promise.resolve([]),
    tx
      .select({
        allocation: paymentAllocations,
        payment: payments,
        accountName: accounts.name,
        actorName: user.name,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
      .innerJoin(accounts, eq(payments.accountId, accounts.id))
      .leftJoin(user, eq(payments.createdBy, user.id))
      .where(
        and(
          eq(paymentAllocations.organizationId, organizationId),
          inArray(paymentAllocations.obligationId, obligationIds),
        ),
      )
      .orderBy(asc(payments.createdAt), asc(paymentAllocations.id)),
    tx
      .select({
        method: paymentMethodConfigs.method,
        labelOverride: paymentMethodConfigs.labelOverride,
      })
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId)),
  ]);

  const counterpartyIds = [
    ...new Set([
      ...saleRows.map((s) => s.counterpartyId).filter((v): v is string => v !== null),
      ...purchaseRows.map((p) => p.supplierId),
    ]),
  ];
  const allocReceiptIds = allocationJoined
    .map((r) => r.payment.receiptId)
    .filter((id): id is string => id !== null);

  const [counterpartyRows, receiptNumberMap] = await Promise.all([
    counterpartyIds.length > 0
      ? tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.organizationId, organizationId),
              inArray(counterparties.id, counterpartyIds),
            ),
          )
      : Promise.resolve([]),
    paymentReceiptsService.loadReceiptNumbersMap(tx, organizationId, allocReceiptIds),
  ]);

  const saleMap = new Map(saleRows.map((row) => [row.id, row]));
  const purchaseMap = new Map(purchaseRows.map((row) => [row.id, row]));
  const counterpartyMap = new Map(counterpartyRows.map((row) => [row.id, row]));
  const methodOverrideMap = new Map(methodConfigs.map((row) => [row.method, row.labelOverride]));

  const installmentMetaMap = new Map<string, { index: number; total: number }>();
  const siblingsByDoc = new Map<string, string[]>();
  for (const sib of siblingRows) {
    const docKey = sib.saleId
      ? `sale:${sib.saleId}`
      : sib.purchaseId
        ? `purchase:${sib.purchaseId}`
        : '';
    if (!docKey) continue;
    const arr = siblingsByDoc.get(docKey) ?? [];
    arr.push(sib.id);
    siblingsByDoc.set(docKey, arr);
  }
  for (const ids of siblingsByDoc.values()) {
    for (let i = 0; i < ids.length; i += 1) {
      const id = ids[i];
      if (id) {
        installmentMetaMap.set(id, { index: i + 1, total: ids.length });
      }
    }
  }

  const allocsByObligation = new Map<string, ObligationPaymentSummary[]>();
  const settledSumByObligation = new Map<string, Money>();

  for (const row of allocationJoined) {
    const list = allocsByObligation.get(row.allocation.obligationId) ?? [];
    const methodLabel = getEffectivePaymentMethodLabel(
      row.payment.method as PaymentMethod,
      methodOverrideMap.get(row.payment.method) ?? null,
    );

    list.push({
      id: row.allocation.id,
      paymentId: row.payment.id,
      receiptId: row.payment.receiptId ?? null,
      receiptNumber: row.payment.receiptId
        ? (receiptNumberMap.get(row.payment.receiptId) ?? null)
        : null,
      allocatedAmount: Money.fromString(row.allocation.allocatedAmount).toFixed(),
      paymentAmount: Money.fromString(row.payment.amount).toFixed(),
      method: row.payment.method as PaymentMethod,
      methodLabel,
      referenceNumber: row.payment.referenceNumber,
      accountName: row.accountName,
      paymentDate: row.payment.paymentDate,
      status: row.payment.status as PaymentStatus,
      createdAt: row.payment.createdAt.toISOString(),
      createdByName: row.actorName ?? 'Equipo del negocio',
    });
    allocsByObligation.set(row.allocation.obligationId, list);

    if (row.payment.status === 'settled') {
      const prev = settledSumByObligation.get(row.allocation.obligationId) ?? Money.zero();
      settledSumByObligation.set(
        row.allocation.obligationId,
        prev.add(Money.fromString(row.allocation.allocatedAmount)),
      );
    }
  }

  return obligationRows.map((row) => {
    const expectedMoney = Money.fromString(row.expectedAmount);
    const paidMoney = settledSumByObligation.get(row.id) ?? Money.zero();
    const rawRemaining = expectedMoney.sub(paidMoney);
    const remainingMoney = rawRemaining.isPositive() ? rawRemaining : Money.zero();

    const saleRow = row.saleId ? saleMap.get(row.saleId) : undefined;
    const purchaseRow = row.purchaseId ? purchaseMap.get(row.purchaseId) : undefined;

    const docStatus = saleRow?.status ?? purchaseRow?.status ?? 'confirmed';
    const docCreatedBy = saleRow?.createdBy ?? purchaseRow?.createdBy ?? null;
    const documentId = row.saleId ?? row.purchaseId ?? row.id;
    const documentHref = row.saleId ? `/ventas/${documentId}` : `/compras/${documentId}`;

    const voucherType = (saleRow?.voucherType ?? purchaseRow?.voucherType ?? '03') as VoucherType;
    let voucherNumber = 'Sin número';
    if (saleRow) {
      voucherNumber =
        saleRow.series && saleRow.correlativo !== null
          ? formatVoucherId(saleRow.series.trim(), saleRow.correlativo)
          : `#${saleRow.internalNumber}`;
    } else if (purchaseRow) {
      voucherNumber = formatVoucherId(purchaseRow.series.trim(), purchaseRow.correlativo);
    }

    const issueDate = saleRow?.issueDate ?? purchaseRow?.issueDate ?? row.dueDate;
    const currency: Currency =
      (saleRow?.currency ?? purchaseRow?.currency ?? 'PEN').trim() === 'USD' ? 'USD' : 'PEN';
    const exchangeRateRaw = saleRow?.exchangeRate ?? purchaseRow?.exchangeRate ?? null;
    const exchangeRate = exchangeRateRaw ? parseExchangeRate(exchangeRateRaw) : null;
    const documentTotal = Money.fromString(
      saleRow?.total ?? purchaseRow?.total ?? row.expectedAmount,
    ).toFixed();

    const cpId = saleRow?.counterpartyId ?? purchaseRow?.supplierId ?? null;
    const cp = cpId ? counterpartyMap.get(cpId) : undefined;
    const counterpartyName = cp
      ? cp.tradeName?.trim() || cp.legalName
      : row.kind === 'receivable'
        ? 'Cliente'
        : 'Proveedor';
    const counterpartyDocument =
      cp && cp.documentType !== '0'
        ? `${DOC_SHORT_LABELS[cp.documentType]} ${cp.documentNumber}`
        : null;

    const installmentMeta = installmentMetaMap.get(row.id) ?? { index: 1, total: 1 };
    const isOverdue =
      row.status !== 'settled' && remainingMoney.isPositive() && row.dueDate < today;
    const daysOverdue = isOverdue ? Math.max(0, diffCalendarDays(row.dueDate, today)) : 0;
    const remainingPen = convertToPenStrict(remainingMoney, currency, exchangeRate).toFixed();

    return {
      docStatus,
      docCreatedBy,
      item: {
        id: row.id,
        kind: row.kind as ObligationKind,
        status: row.status as ObligationStatus,
        dueDate: row.dueDate,
        isOverdue,
        daysOverdue,
        expectedAmount: expectedMoney.toFixed(),
        paidAmount: paidMoney.toFixed(),
        remainingAmount: remainingMoney.toFixed(),
        currency,
        exchangeRate,
        remainingPen,
        installmentNumber: installmentMeta.index,
        totalInstallments: installmentMeta.total,
        documentId,
        documentHref,
        voucherType,
        voucherNumber,
        issueDate,
        documentTotal,
        counterpartyId: cpId,
        counterpartyName,
        counterpartyDocument,
        allocations: allocsByObligation.get(row.id) ?? [],
      },
    };
  });
}
