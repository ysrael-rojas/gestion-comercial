import type { PayablesAgingReport, ReceivablesAgingReport } from '@gestion-comercial/contract';
import {
  counterparties,
  type OrganizationTx,
  paymentAllocations,
  paymentObligations,
  payments,
  purchases,
  sales,
} from '@gestion-comercial/db';
import {
  type AgingBucket,
  type CounterpartyDocumentType,
  type Currency,
  calculateAgingSummary,
  classifyAgingBucket,
  diffCalendarDays,
  Money,
  type VoucherType,
} from '@gestion-comercial/domain';
import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { DOCUMENT_TYPE_LABELS, formatDocumentDisplay } from '../reports-labels.js';
import { toPenAmount } from './shared.js';

export type AgingReportHeader = Omit<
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
>;

export async function buildAgingReport(
  tx: OrganizationTx,
  organizationId: string,
  reportType: 'receivables-aging' | 'payables-aging',
  today: string,
  header: AgingReportHeader,
): Promise<ReceivablesAgingReport | PayablesAgingReport> {
  const asOfDate = header.preset === 'this_month' || header.preset === 'today' ? today : header.to;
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

  const [saleRows, purchaseRows] = await Promise.all([
    saleIds.length > 0
      ? tx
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
      : Promise.resolve([]),
    purchaseIds.length > 0
      ? tx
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
      : Promise.resolve([]),
  ]);

  const saleMap = new Map(saleRows.map((s) => [s.id, s]));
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

    if (sale && (sale.status === 'voided' || sale.issueDate > asOfDate)) continue;
    if (purchase && (purchase.status === 'voided' || purchase.issueDate > asOfDate)) continue;
    if (!sale && !purchase) continue;

    const expected = Money.fromString(ob.expectedAmount);
    const paid = paidByObligation.get(ob.id) ?? Money.zero();
    const pending = expected.sub(paid);
    if (!pending.isPositive()) continue;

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

    const statusLabel = isOverdue ? 'Vencido' : paid.isPositive() ? 'Abonado parcial' : 'Pendiente';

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
