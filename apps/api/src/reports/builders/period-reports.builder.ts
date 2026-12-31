import type {
  IncomeStatementReport,
  PurchasesPeriodReport,
  SalesPeriodReport,
} from '@gestion-comercial/contract';
import {
  accounts,
  counterparties,
  ledgerEntries,
  type OrganizationTx,
  paymentAllocations,
  paymentObligations,
  payments,
  purchases,
  sales,
  user,
} from '@gestion-comercial/db';
import {
  type CounterpartyDocumentType,
  type Currency,
  calculateSimplifiedIncomeStatement,
  type DocumentStatus,
  documentSign,
  type LedgerSourceType,
  Money,
  signedMoney,
  type VoucherType,
} from '@gestion-comercial/domain';
import { and, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  formatDocumentDisplay,
  LEDGER_SOURCE_LABELS,
  sanitizeHumanNote,
} from '../reports-labels.js';
import { toPenAmount } from './shared.js';

export type SalesPeriodHeader = Omit<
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
>;

export type PurchasesPeriodHeader = Omit<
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
>;

export type IncomeStatementHeader = Omit<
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
>;

export async function buildSalesPeriodReport(
  tx: OrganizationTx,
  organizationId: string,
  header: SalesPeriodHeader,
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
  const sellerIds = [...new Set(saleRows.map((s) => s.createdBy))];

  const [settledPayments, sellerRows] = await Promise.all([
    saleIds.length > 0
      ? tx
          .select({
            saleId: paymentObligations.saleId,
            amount: paymentAllocations.allocatedAmount,
            currency: payments.currency,
            exchangeRate: payments.exchangeRate,
          })
          .from(paymentAllocations)
          .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
          .innerJoin(paymentObligations, eq(paymentAllocations.obligationId, paymentObligations.id))
          .where(
            and(
              eq(paymentAllocations.organizationId, organizationId),
              inArray(paymentObligations.saleId, saleIds),
              eq(payments.status, 'settled'),
            ),
          )
      : Promise.resolve([]),
    sellerIds.length > 0
      ? tx.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, sellerIds))
      : Promise.resolve([]),
  ]);

  const collectedPenBySale = new Map<string, Money>();
  for (const p of settledPayments) {
    if (!p.saleId) continue;
    const prev = collectedPenBySale.get(p.saleId) ?? Money.zero();
    collectedPenBySale.set(
      p.saleId,
      prev.add(toPenAmount(Money.fromString(p.amount), p.currency, p.exchangeRate)),
    );
  }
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

export async function buildPurchasesPeriodReport(
  tx: OrganizationTx,
  organizationId: string,
  header: PurchasesPeriodHeader,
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
          .innerJoin(paymentObligations, eq(paymentAllocations.obligationId, paymentObligations.id))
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
    paidPenByPurchase.set(
      p.purchaseId,
      prev.add(toPenAmount(Money.fromString(p.amount), p.currency, p.exchangeRate)),
    );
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

export async function buildIncomeStatementReport(
  tx: OrganizationTx,
  organizationId: string,
  header: IncomeStatementHeader,
): Promise<IncomeStatementReport> {
  const [saleRows, purchaseRows, directOutflows] = await Promise.all([
    tx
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
      ),
    tx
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
      ),
    tx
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
      .orderBy(desc(ledgerEntries.businessDate), desc(ledgerEntries.occurredAt)),
  ]);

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
