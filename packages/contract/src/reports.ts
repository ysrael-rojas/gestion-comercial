import {
  AGING_BUCKETS,
  REPORT_DATE_PRESETS,
  REPORT_EXPORT_FORMATS,
  REPORT_TYPES,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { AccountKindSchema, CurrencySchema, LedgerDirectionSchema } from './accounts.js';
import { MoneyStringSchema } from './common.js';
import { IsoDateSchema } from './config.js';

export const ReportTypeSchema = z.enum(REPORT_TYPES);
export const ReportDatePresetSchema = z.enum(REPORT_DATE_PRESETS);
export const ReportExportFormatSchema = z.enum(REPORT_EXPORT_FORMATS);
export const AgingBucketSchema = z.enum(AGING_BUCKETS);
export const ReportJobStatusSchema = z.enum(['queued', 'processing', 'completed', 'failed']);

export const MAX_CUSTOM_REPORT_RANGE_DAYS = 366;

const MS_PER_DAY = 86_400_000;

function validateReportDateRange(data: { from?: string; to?: string }, ctx: z.RefinementCtx): void {
  if (!data.from || !data.to) {
    return;
  }
  if (data.from > data.to) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['from'],
      message: 'La fecha inicial no puede ser posterior a la fecha final.',
    });
    return;
  }
  const fromMs = Date.parse(`${data.from}T00:00:00Z`);
  const toMs = Date.parse(`${data.to}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    return;
  }
  const inclusiveDays = Math.floor((toMs - fromMs) / MS_PER_DAY) + 1;
  if (inclusiveDays > MAX_CUSTOM_REPORT_RANGE_DAYS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['to'],
      message: `El rango de fechas no puede superar los ${MAX_CUSTOM_REPORT_RANGE_DAYS} días.`,
    });
  }
}

export const GetReportQuerySchema = z
  .object({
    preset: ReportDatePresetSchema.optional(),
    from: IsoDateSchema.optional(),
    to: IsoDateSchema.optional(),
  })
  .superRefine(validateReportDateRange);

export const StartReportExportBodySchema = z
  .object({
    format: ReportExportFormatSchema,
    preset: ReportDatePresetSchema.optional(),
    from: IsoDateSchema.optional(),
    to: IsoDateSchema.optional(),
  })
  .superRefine(validateReportDateRange);

export const StartReportExportResponseSchema = z.object({
  jobId: z.string().uuid(),
  status: ReportJobStatusSchema,
  reportType: ReportTypeSchema,
  format: ReportExportFormatSchema,
  from: IsoDateSchema,
  to: IsoDateSchema,
  createdAt: z.string(),
});

export const ReportJobStatusResponseSchema = z.object({
  jobId: z.string().uuid(),
  status: ReportJobStatusSchema,
  reportType: ReportTypeSchema,
  format: ReportExportFormatSchema,
  from: IsoDateSchema,
  to: IsoDateSchema,
  fileName: z.string().nullable(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  errorMessage: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

const BaseReportHeaderSchema = z.object({
  title: z.string(),
  subtitle: z.string(),
  recommendedFormat: ReportExportFormatSchema,
  organizationName: z.string(),
  organizationRuc: z.string(),
  generatedAt: z.string(),
  preset: ReportDatePresetSchema,
  from: IsoDateSchema,
  to: IsoDateSchema,
  hasData: z.boolean(),
});

export const CashTodaySessionSummarySchema = z.object({
  id: z.string().uuid(),
  accountName: z.string(),
  currency: CurrencySchema,
  status: z.enum(['open', 'closed']),
  openedAt: z.string(),
  openedByName: z.string(),
  closedAt: z.string().nullable(),
  closedByName: z.string().nullable(),
  openingAmount: MoneyStringSchema,
  expectedAmount: MoneyStringSchema,
  countedAmount: MoneyStringSchema.nullable(),
  differenceAmount: MoneyStringSchema.nullable(),
  closingNote: z.string().nullable(),
});

export const CashTodayMovementRowSchema = z.object({
  id: z.string().uuid(),
  occurredAt: z.string(),
  businessDate: IsoDateSchema,
  accountName: z.string(),
  currency: CurrencySchema,
  amount: MoneyStringSchema,
  direction: LedgerDirectionSchema,
  directionLabel: z.string(),
  methodLabel: z.string(),
  actorName: z.string(),
  description: z.string(),
  amountPen: MoneyStringSchema,
});

export const CashTodayReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('cash-today'),
  currency: z.literal('PEN'),
  totalInPen: MoneyStringSchema,
  totalOutPen: MoneyStringSchema,
  netChangePen: MoneyStringSchema,
  closingBalancePen: MoneyStringSchema.nullable(),
  totalInUsd: MoneyStringSchema,
  totalOutUsd: MoneyStringSchema,
  netChangeUsd: MoneyStringSchema,
  closingBalanceUsd: MoneyStringSchema.nullable(),
  hasUsdActivity: z.boolean(),
  sessions: z.array(CashTodaySessionSummarySchema),
  movements: z.array(CashTodayMovementRowSchema),
});

export const CashFlowAccountRowSchema = z.object({
  accountId: z.string().uuid(),
  accountName: z.string(),
  kind: AccountKindSchema,
  kindLabel: z.string(),
  currency: CurrencySchema,
  openingPeriodBalance: MoneyStringSchema,
  totalIn: MoneyStringSchema,
  totalOut: MoneyStringSchema,
  netFlow: MoneyStringSchema,
  closingPeriodBalance: MoneyStringSchema,
  movementCount: z.number().int().nonnegative(),
});

export const CashFlowMovementRowSchema = z.object({
  id: z.string().uuid(),
  occurredAt: z.string(),
  businessDate: IsoDateSchema,
  accountName: z.string(),
  currency: CurrencySchema,
  direction: LedgerDirectionSchema,
  directionLabel: z.string(),
  methodLabel: z.string(),
  actorName: z.string(),
  description: z.string(),
  amount: MoneyStringSchema,
});

export const CashFlowReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('cash-flow'),
  totalInPen: MoneyStringSchema,
  totalOutPen: MoneyStringSchema,
  netFlowPen: MoneyStringSchema,
  totalInUsd: MoneyStringSchema,
  totalOutUsd: MoneyStringSchema,
  netFlowUsd: MoneyStringSchema,
  movementsTruncated: z.boolean(),
  totalMovementsCount: z.number().int().nonnegative(),
  accounts: z.array(CashFlowAccountRowSchema),
  movements: z.array(CashFlowMovementRowSchema),
});

export const AgingBucketSummaryItemSchema = z.object({
  bucket: AgingBucketSchema,
  amountPen: MoneyStringSchema,
  count: z.number().int().nonnegative(),
});

export const AgingPartySummaryRowSchema = z.object({
  partyId: z.string().uuid(),
  partyName: z.string(),
  documentLabel: z.string(),
  documentNumber: z.string(),
  totalPendingPen: MoneyStringSchema,
  currentPen: MoneyStringSchema,
  overduePen: MoneyStringSchema,
  bucket0To30Pen: MoneyStringSchema,
  bucket31To60Pen: MoneyStringSchema,
  bucket61To90Pen: MoneyStringSchema,
  bucket90PlusPen: MoneyStringSchema,
  pendingItemsCount: z.number().int().nonnegative(),
});

export const AgingObligationRowSchema = z.object({
  obligationId: z.string().uuid(),
  partyName: z.string(),
  documentLabel: z.string(),
  documentNumber: z.string(),
  voucherLabel: z.string(),
  issueDate: IsoDateSchema,
  dueDate: IsoDateSchema,
  daysPastDue: z.number().int(),
  isOverdue: z.boolean(),
  bucket: AgingBucketSchema,
  currency: CurrencySchema,
  expectedAmount: MoneyStringSchema,
  paidAmount: MoneyStringSchema,
  pendingAmount: MoneyStringSchema,
  pendingPen: MoneyStringSchema,
  statusLabel: z.string(),
});

export const ReceivablesAgingReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('receivables-aging'),
  asOfDate: IsoDateSchema,
  totalPendingPen: MoneyStringSchema,
  currentPen: MoneyStringSchema,
  overduePen: MoneyStringSchema,
  overdueCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  buckets: z.array(AgingBucketSummaryItemSchema),
  byParty: z.array(AgingPartySummaryRowSchema),
  items: z.array(AgingObligationRowSchema),
});

export const PayablesAgingReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('payables-aging'),
  asOfDate: IsoDateSchema,
  totalPendingPen: MoneyStringSchema,
  currentPen: MoneyStringSchema,
  overduePen: MoneyStringSchema,
  overdueCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  buckets: z.array(AgingBucketSummaryItemSchema),
  byParty: z.array(AgingPartySummaryRowSchema),
  items: z.array(AgingObligationRowSchema),
});

export const SalesPeriodCustomerRowSchema = z.object({
  customerName: z.string(),
  documentLabel: z.string(),
  documentNumber: z.string(),
  salesCount: z.number().int().nonnegative(),
  totalPen: MoneyStringSchema,
  collectedPen: MoneyStringSchema,
  pendingPen: MoneyStringSchema,
});

export const SalesPeriodItemRowSchema = z.object({
  saleId: z.string().uuid(),
  issueDate: IsoDateSchema,
  voucherLabel: z.string(),
  customerName: z.string(),
  customerDocument: z.string(),
  currency: CurrencySchema,
  subtotal: MoneyStringSchema,
  igvAmount: MoneyStringSchema,
  total: MoneyStringSchema,
  totalPen: MoneyStringSchema,
  statusLabel: z.string(),
  paymentStatusLabel: z.string(),
  sellerName: z.string(),
});

export const SalesPeriodReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('sales-period'),
  salesCount: z.number().int().nonnegative(),
  voidedCount: z.number().int().nonnegative(),
  totalNetPen: MoneyStringSchema,
  totalIgvPen: MoneyStringSchema,
  totalPen: MoneyStringSchema,
  collectedPen: MoneyStringSchema,
  pendingPen: MoneyStringSchema,
  byCustomer: z.array(SalesPeriodCustomerRowSchema),
  items: z.array(SalesPeriodItemRowSchema),
});

export const PurchasesPeriodSupplierRowSchema = z.object({
  supplierName: z.string(),
  documentLabel: z.string(),
  documentNumber: z.string(),
  purchasesCount: z.number().int().nonnegative(),
  totalPen: MoneyStringSchema,
  deductibleIgvPen: MoneyStringSchema,
  paidPen: MoneyStringSchema,
  pendingPen: MoneyStringSchema,
});

export const PurchasesPeriodItemRowSchema = z.object({
  purchaseId: z.string().uuid(),
  issueDate: IsoDateSchema,
  voucherLabel: z.string(),
  supplierName: z.string(),
  supplierDocument: z.string(),
  currency: CurrencySchema,
  subtotal: MoneyStringSchema,
  igvAmount: MoneyStringSchema,
  total: MoneyStringSchema,
  totalPen: MoneyStringSchema,
  deductibleIgvLabel: z.string(),
  isDeductibleIgv: z.boolean(),
  statusLabel: z.string(),
  paymentStatusLabel: z.string(),
});

export const PurchasesPeriodReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('purchases-period'),
  purchasesCount: z.number().int().nonnegative(),
  voidedCount: z.number().int().nonnegative(),
  totalNetPen: MoneyStringSchema,
  deductibleIgvPen: MoneyStringSchema,
  nonDeductibleIgvPen: MoneyStringSchema,
  totalPen: MoneyStringSchema,
  paidPen: MoneyStringSchema,
  pendingPen: MoneyStringSchema,
  bySupplier: z.array(PurchasesPeriodSupplierRowSchema),
  items: z.array(PurchasesPeriodItemRowSchema),
});

export const IgvMonthlyDocumentRowSchema = z.object({
  kind: z.enum(['sale', 'purchase']),
  kindLabel: z.string(),
  issueDate: IsoDateSchema,
  voucherLabel: z.string(),
  partyName: z.string(),
  partyDocument: z.string(),
  baseAmountPen: MoneyStringSchema,
  igvPen: MoneyStringSchema,
  totalPen: MoneyStringSchema,
  appliesToBalanceLabel: z.string(),
});

export const IgvMonthlyReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('igv-monthly'),
  salesCount: z.number().int().nonnegative(),
  deductiblePurchasesCount: z.number().int().nonnegative(),
  nonDeductiblePurchasesCount: z.number().int().nonnegative(),
  salesIgvPen: MoneyStringSchema,
  purchasesValidIgvPen: MoneyStringSchema,
  purchasesNonDeductibleIgvPen: MoneyStringSchema,
  netIgvPen: MoneyStringSchema,
  amountToPayPen: MoneyStringSchema,
  favorBalancePen: MoneyStringSchema,
  status: z.enum(['payable', 'in_favor', 'zero']),
  documents: z.array(IgvMonthlyDocumentRowSchema),
});

export const RentAdvanceReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('rent-advance'),
  taxRegimeLabel: z.string(),
  fiscalYear: z.number().int(),
  uitValuePen: MoneyStringSchema,
  uitLegalReference: z.string(),
  uitLimit: z.number().int().positive(),
  thresholdPen: MoneyStringSchema,
  annualNetIncomePen: MoneyStringSchema,
  periodNetIncomePen: MoneyStringSchema,
  salesCount: z.number().int().nonnegative(),
  exceedsLimit: z.boolean(),
  appliedRate: z.string(),
  appliedRatePercent: z.string(),
  advancePaymentPen: MoneyStringSchema,
  tier: z.enum(['up_to_300_uit', 'over_300_uit']),
  legalNote: z.string(),
});

export const IncomeStatementExpenseRowSchema = z.object({
  id: z.string().uuid(),
  businessDate: IsoDateSchema,
  accountName: z.string(),
  description: z.string(),
  amountPen: MoneyStringSchema,
});

export const IncomeStatementReportSchema = BaseReportHeaderSchema.extend({
  reportType: z.literal('income-statement'),
  salesCount: z.number().int().nonnegative(),
  purchasesCount: z.number().int().nonnegative(),
  expensesCount: z.number().int().nonnegative(),
  salesNetPen: MoneyStringSchema,
  purchasesNetPen: MoneyStringSchema,
  grossMarginPen: MoneyStringSchema,
  operatingExpensesPen: MoneyStringSchema,
  netResultPen: MoneyStringSchema,
  resultStatus: z.enum(['profit', 'loss', 'break_even']),
  expenseItems: z.array(IncomeStatementExpenseRowSchema),
});

export const ReportDataResponseSchema = z.discriminatedUnion('reportType', [
  CashTodayReportSchema,
  CashFlowReportSchema,
  ReceivablesAgingReportSchema,
  PayablesAgingReportSchema,
  SalesPeriodReportSchema,
  PurchasesPeriodReportSchema,
  IgvMonthlyReportSchema,
  RentAdvanceReportSchema,
  IncomeStatementReportSchema,
]);

export type ReportType = z.infer<typeof ReportTypeSchema>;
export type ReportDatePreset = z.infer<typeof ReportDatePresetSchema>;
export type ReportExportFormat = z.infer<typeof ReportExportFormatSchema>;
export type AgingBucket = z.infer<typeof AgingBucketSchema>;
export type ReportJobStatus = z.infer<typeof ReportJobStatusSchema>;
export type GetReportQuery = z.infer<typeof GetReportQuerySchema>;
export type StartReportExportBody = z.infer<typeof StartReportExportBodySchema>;
export type StartReportExportResponse = z.infer<typeof StartReportExportResponseSchema>;
export type ReportJobStatusResponse = z.infer<typeof ReportJobStatusResponseSchema>;
export type CashTodayReport = z.infer<typeof CashTodayReportSchema>;
export type CashFlowReport = z.infer<typeof CashFlowReportSchema>;
export type ReceivablesAgingReport = z.infer<typeof ReceivablesAgingReportSchema>;
export type PayablesAgingReport = z.infer<typeof PayablesAgingReportSchema>;
export type SalesPeriodReport = z.infer<typeof SalesPeriodReportSchema>;
export type PurchasesPeriodReport = z.infer<typeof PurchasesPeriodReportSchema>;
export type IgvMonthlyReport = z.infer<typeof IgvMonthlyReportSchema>;
export type RentAdvanceReport = z.infer<typeof RentAdvanceReportSchema>;
export type IncomeStatementReport = z.infer<typeof IncomeStatementReportSchema>;
export type ReportDataResponse = z.infer<typeof ReportDataResponseSchema>;
