import type { IgvMonthlyReport, RentAdvanceReport } from '@gestion-comercial/contract';
import {
  counterparties,
  legalThresholds,
  type OrganizationTx,
  purchases,
  sales,
} from '@gestion-comercial/db';
import {
  type CounterpartyDocumentType,
  type Currency,
  calculateMonthlyIgv,
  calculateRmtRentAdvance,
  documentSign,
  type LegalThresholdRuleInput,
  Money,
  RMT_REDUCED_RATE_UIT_LIMIT,
  resolveActiveUit,
  signedMoney,
  type VoucherType,
} from '@gestion-comercial/domain';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import {
  DOCUMENT_TYPE_LABELS,
  formatDocumentDisplay,
  TAX_REGIME_LABELS,
} from '../reports-labels.js';
import { toPenAmount } from './shared.js';

export type IgvMonthlyHeader = Omit<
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
>;

export type RentAdvanceHeader = Omit<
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
>;

export async function buildIgvMonthlyReport(
  tx: OrganizationTx,
  organizationId: string,
  header: IgvMonthlyHeader,
): Promise<IgvMonthlyReport> {
  const [saleRows, purchaseRows] = await Promise.all([
    tx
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
      .orderBy(desc(sales.issueDate), desc(sales.internalNumber)),
    tx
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
      .orderBy(desc(purchases.issueDate), desc(purchases.internalNumber)),
  ]);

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

export async function buildRentAdvanceReport(
  tx: OrganizationTx,
  organizationId: string,
  taxRegime: string,
  header: RentAdvanceHeader,
): Promise<RentAdvanceReport> {
  const fiscalYear = Number(header.to.slice(0, 4));
  const yearStart = `${String(fiscalYear).padStart(4, '0')}-01-01`;

  const [thresholdRows, yearSales] = await Promise.all([
    tx
      .select({
        kind: legalThresholds.kind,
        amount: legalThresholds.amount,
        currency: legalThresholds.currency,
        validFrom: legalThresholds.validFrom,
        validTo: legalThresholds.validTo,
        legalReference: legalThresholds.legalReference,
      })
      .from(legalThresholds)
      .where(eq(legalThresholds.kind, 'uit')),
    tx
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
      ),
  ]);

  const uitRules: LegalThresholdRuleInput[] = thresholdRows.map((row) => ({
    kind: row.kind,
    amount: row.amount,
    currency: row.currency.trim() as Currency,
    validFrom: row.validFrom,
    validTo: row.validTo,
    legalReference: row.legalReference,
  }));

  const activeUit = resolveActiveUit(uitRules, header.to);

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
