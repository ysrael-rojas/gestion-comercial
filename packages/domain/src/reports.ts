import { Decimal } from 'decimal.js';
import { businessDate } from './business-date.js';
import { MONEY_ROUNDING_HALF_UP, Money } from './money.js';
import { type LegalThresholdRuleInput, resolveActiveLegalThreshold } from './rules/banking-law.js';

export const REPORT_TYPES = [
  'cash-today',
  'cash-flow',
  'receivables-aging',
  'payables-aging',
  'sales-period',
  'purchases-period',
  'igv-monthly',
  'rent-advance',
  'income-statement',
] as const;

export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_DATE_PRESETS = [
  'today',
  'yesterday',
  'this_month',
  'last_month',
  'custom',
] as const;

export type ReportDatePreset = (typeof REPORT_DATE_PRESETS)[number];

export const REPORT_EXPORT_FORMATS = ['pdf', 'xlsx'] as const;

export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

export const AGING_BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const;

export type AgingBucket = (typeof AGING_BUCKETS)[number];

/**
 * UIT vigente en Perú para 2026: S/ 5,500.00 (D.S. N.° 301-2025-EF, publicado 17/12/2025,
 * vigente desde 01/01/2026 — verificado 2026-12-03).
 */
export const DEFAULT_UIT_2026_PEN = '5500.00';

export const DEFAULT_UIT_2026_REFERENCE = 'D.S. N.° 301-2025-EF — UIT vigente 2026: S/ 5,500';

/**
 * Régimen MYPE Tributario (D.L. N.° 1269, Art. 6 — verificado 2026-12-03):
 * - Hasta 300 UIT de ingresos netos anuales: pago a cuenta mensual de 1.0%.
 * - Más de 300 UIT de ingresos netos anuales: coeficiente o 1.5%, el que resulte mayor.
 */
export const RMT_REDUCED_RATE_UIT_LIMIT = 300;
export const RMT_REDUCED_RATE = '0.0100';
export const RMT_EXCEEDED_RATE = '0.0150';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function parseIsoDateParts(isoDate: string): { year: number; month: number; day: number } {
  if (!ISO_DATE_REGEX.test(isoDate)) {
    throw new RangeError(`Invalid ISO date: "${isoDate}"`);
  }
  const [yearRaw, monthRaw, dayRaw] = isoDate.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Non-existent calendar date: "${isoDate}"`);
  }
  return { year, month, day };
}

function toUtcMidnightMs(isoDate: string): number {
  const { year, month, day } = parseIsoDateParts(isoDate);
  return Date.UTC(year, month - 1, day);
}

function formatUtcIsoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Diferencia exacta en días calendario (`laterIso - earlierIso`).
 * Positivo si `laterIso > earlierIso`, negativo si `laterIso < earlierIso`.
 */
export function diffCalendarDays(earlierIso: string, laterIso: string): number {
  const earlierMs = toUtcMidnightMs(earlierIso);
  const laterMs = toUtcMidnightMs(laterIso);
  return Math.round((laterMs - earlierMs) / MS_PER_DAY);
}

export interface ResolveReportDateRangeInput {
  preset?: ReportDatePreset;
  from?: string;
  to?: string;
  referenceDate?: string;
}

export interface ResolvedReportDateRange {
  preset: ReportDatePreset;
  from: string;
  to: string;
}

/**
 * Resuelve los atajos rápidos de fecha de reportes (`Hoy`, `Ayer`, `Este mes`, `Mes pasado` o rango manual)
 * usando la fecha de negocio local en `America/Lima`.
 */
export function resolveReportDateRange(
  input: ResolveReportDateRangeInput = {},
): ResolvedReportDateRange {
  const today = input.referenceDate ?? businessDate();
  const { year, month } = parseIsoDateParts(today);
  const preset: ReportDatePreset =
    input.preset ?? (input.from && input.to ? 'custom' : 'this_month');

  switch (preset) {
    case 'today':
      return { preset, from: today, to: today };
    case 'yesterday': {
      const yesterday = formatUtcIsoDate(toUtcMidnightMs(today) - MS_PER_DAY);
      return { preset, from: yesterday, to: yesterday };
    }
    case 'this_month': {
      const monthStart = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
      return { preset, from: monthStart, to: today };
    }
    case 'last_month': {
      const firstOfCurrentMonthMs = Date.UTC(year, month - 1, 1);
      const lastDayPrevMonth = new Date(firstOfCurrentMonthMs - MS_PER_DAY);
      const prevYear = lastDayPrevMonth.getUTCFullYear();
      const prevMonth = lastDayPrevMonth.getUTCMonth() + 1;
      const from = `${String(prevYear).padStart(4, '0')}-${String(prevMonth).padStart(2, '0')}-01`;
      const to = lastDayPrevMonth.toISOString().slice(0, 10);
      return { preset, from, to };
    }
    case 'custom': {
      const from = input.from ?? today;
      const to = input.to ?? from;
      if (toUtcMidnightMs(from) > toUtcMidnightMs(to)) {
        throw new RangeError(`Report start date "${from}" cannot be after end date "${to}"`);
      }
      return { preset, from, to };
    }
  }
}

export function classifyAgingBucket(daysPastDue: number): AgingBucket {
  if (daysPastDue <= 30) {
    return '0-30';
  }
  if (daysPastDue <= 60) {
    return '31-60';
  }
  if (daysPastDue <= 90) {
    return '61-90';
  }
  return '90+';
}

export interface AgingItemInput {
  pendingPen: string;
  dueDate: string;
}

export interface AgingBucketSummary {
  bucket: AgingBucket;
  amountPen: string;
  count: number;
}

export interface AgingSummaryResult {
  totalPendingPen: string;
  currentPen: string;
  overduePen: string;
  overdueCount: number;
  totalCount: number;
  buckets: AgingBucketSummary[];
}

/**
 * Clasifica saldos pendientes por tramos de antigüedad (`0-30`, `31-60`, `61-90`, `90+` días)
 * respecto a la fecha de corte `asOfDate`. Todo importe se acumula con `Money` (`decimal.js`).
 * Los documentos aún por vencer (`daysPastDue <= 0`) forman parte del tramo `0-30` y además
 * se informan por separado en `currentPen`.
 */
export function calculateAgingSummary(
  items: ReadonlyArray<AgingItemInput>,
  asOfDate: string = businessDate(),
): AgingSummaryResult {
  parseIsoDateParts(asOfDate);

  let totalPending = Money.zero();
  let current = Money.zero();
  let overdue = Money.zero();
  let overdueCount = 0;
  let totalCount = 0;

  const bucketAmounts: Record<AgingBucket, Money> = {
    '0-30': Money.zero(),
    '31-60': Money.zero(),
    '61-90': Money.zero(),
    '90+': Money.zero(),
  };
  const bucketCounts: Record<AgingBucket, number> = {
    '0-30': 0,
    '31-60': 0,
    '61-90': 0,
    '90+': 0,
  };

  for (const item of items) {
    const amount = Money.fromString(item.pendingPen);
    if (!amount.isPositive()) {
      continue;
    }

    const daysPastDue = diffCalendarDays(item.dueDate, asOfDate);
    const bucket = classifyAgingBucket(daysPastDue);

    totalPending = totalPending.add(amount);
    totalCount += 1;

    if (daysPastDue > 0) {
      overdue = overdue.add(amount);
      overdueCount += 1;
    } else {
      current = current.add(amount);
    }

    bucketAmounts[bucket] = bucketAmounts[bucket].add(amount);
    bucketCounts[bucket] += 1;
  }

  return {
    totalPendingPen: totalPending.toFixed(),
    currentPen: current.toFixed(),
    overduePen: overdue.toFixed(),
    overdueCount,
    totalCount,
    buckets: AGING_BUCKETS.map((bucket) => ({
      bucket,
      amountPen: bucketAmounts[bucket].toFixed(),
      count: bucketCounts[bucket],
    })),
  };
}

export interface CalculateMonthlyIgvInput {
  salesIgvPen: string;
  purchasesValidIgvPen: string;
  purchasesNonDeductibleIgvPen?: string;
}

export type MonthlyIgvStatus = 'payable' | 'in_favor' | 'zero';

export interface MonthlyIgvResult {
  salesIgvPen: string;
  purchasesValidIgvPen: string;
  purchasesNonDeductibleIgvPen: string;
  netIgvPen: string;
  amountToPayPen: string;
  favorBalancePen: string;
  status: MonthlyIgvStatus;
}

/**
 * Calcula el IGV neto mensual: `igv_ventas - igv_compras_validas` en `Money`/`Decimal`.
 */
export function calculateMonthlyIgv(input: CalculateMonthlyIgvInput): MonthlyIgvResult {
  const salesIgv = Money.fromString(input.salesIgvPen);
  const validPurchasesIgv = Money.fromString(input.purchasesValidIgvPen);
  const nonDeductibleIgv = Money.fromString(input.purchasesNonDeductibleIgvPen ?? '0.00');
  const netIgv = salesIgv.sub(validPurchasesIgv);

  let status: MonthlyIgvStatus = 'zero';
  let amountToPay = Money.zero();
  let favorBalance = Money.zero();

  if (netIgv.gt(Money.zero())) {
    status = 'payable';
    amountToPay = netIgv;
  } else if (netIgv.lt(Money.zero())) {
    status = 'in_favor';
    favorBalance = netIgv.abs();
  }

  return {
    salesIgvPen: salesIgv.toFixed(),
    purchasesValidIgvPen: validPurchasesIgv.toFixed(),
    purchasesNonDeductibleIgvPen: nonDeductibleIgv.toFixed(),
    netIgvPen: netIgv.toFixed(),
    amountToPayPen: amountToPay.toFixed(),
    favorBalancePen: favorBalance.toFixed(),
    status,
  };
}

export interface ResolvedUitResult {
  amountPen: string;
  validFrom: string;
  validTo: string | null;
  legalReference: string;
}

export function resolveActiveUit(
  thresholds: ReadonlyArray<LegalThresholdRuleInput>,
  onDate: string = businessDate(),
): ResolvedUitResult {
  const active = resolveActiveLegalThreshold(thresholds, 'uit', 'PEN', onDate);
  if (active) {
    return {
      amountPen: Money.fromString(active.amount).toFixed(),
      validFrom: active.validFrom,
      validTo: active.validTo,
      legalReference: active.legalReference ?? DEFAULT_UIT_2026_REFERENCE,
    };
  }
  return {
    amountPen: DEFAULT_UIT_2026_PEN,
    validFrom: '2026-01-01',
    validTo: null,
    legalReference: DEFAULT_UIT_2026_REFERENCE,
  };
}

export interface CalculateRmtRentAdvanceInput {
  periodNetIncomePen: string;
  annualNetIncomePen: string;
  uitValuePen: string;
  uitLimit?: number;
  reducedRate?: string;
  exceededRate?: string;
}

export type RmtRentTier = 'up_to_300_uit' | 'over_300_uit';

export interface RmtRentAdvanceResult {
  uitValuePen: string;
  uitLimit: number;
  thresholdPen: string;
  annualNetIncomePen: string;
  periodNetIncomePen: string;
  exceedsLimit: boolean;
  appliedRate: string;
  appliedRatePercent: string;
  advancePaymentPen: string;
  tier: RmtRentTier;
}

/**
 * Pago a cuenta mensual del Régimen MYPE Tributario (D.L. N.° 1269):
 * - Hasta 300 UIT de ingresos netos acumulados en el ejercicio: 1.0% sobre los ingresos netos del periodo.
 * - Más de 300 UIT: 1.5% (o coeficiente del ejercicio anterior, el que resulte mayor).
 */
export function calculateRmtRentAdvance(input: CalculateRmtRentAdvanceInput): RmtRentAdvanceResult {
  const periodIncome = Money.fromString(input.periodNetIncomePen);
  const annualIncome = Money.fromString(input.annualNetIncomePen);
  const uitValue = Money.fromString(input.uitValuePen);
  const uitLimit = input.uitLimit ?? RMT_REDUCED_RATE_UIT_LIMIT;

  if (!uitValue.isPositive()) {
    throw new RangeError('UIT value must be positive');
  }
  if (!Number.isInteger(uitLimit) || uitLimit <= 0) {
    throw new RangeError('UIT limit must be a positive integer');
  }

  const thresholdPen = uitValue.mul(uitLimit, MONEY_ROUNDING_HALF_UP);
  const exceedsLimit = annualIncome.gt(thresholdPen);
  const appliedRateDec = new Decimal(
    exceedsLimit
      ? (input.exceededRate ?? RMT_EXCEEDED_RATE)
      : (input.reducedRate ?? RMT_REDUCED_RATE),
  ).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

  const taxableBase = periodIncome.isPositive() ? periodIncome : Money.zero();
  const advancePayment = taxableBase.mul(appliedRateDec, MONEY_ROUNDING_HALF_UP);
  const appliedRatePercent = `${appliedRateDec.times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString()}%`;

  return {
    uitValuePen: uitValue.toFixed(),
    uitLimit,
    thresholdPen: thresholdPen.toFixed(),
    annualNetIncomePen: annualIncome.toFixed(),
    periodNetIncomePen: periodIncome.toFixed(),
    exceedsLimit,
    appliedRate: appliedRateDec.toFixed(4),
    appliedRatePercent,
    advancePaymentPen: advancePayment.toFixed(),
    tier: exceedsLimit ? 'over_300_uit' : 'up_to_300_uit',
  };
}

export interface CalculateSimplifiedIncomeStatementInput {
  salesNetPen: string;
  purchasesNetPen: string;
  operatingExpensesPen: string;
}

export type IncomeStatementResultStatus = 'profit' | 'loss' | 'break_even';

export interface SimplifiedIncomeStatementResult {
  salesNetPen: string;
  purchasesNetPen: string;
  grossMarginPen: string;
  operatingExpensesPen: string;
  netResultPen: string;
  resultStatus: IncomeStatementResultStatus;
}

/**
 * Estado de resultados simplificado: ventas netas - compras netas - gastos directos del periodo.
 */
export function calculateSimplifiedIncomeStatement(
  input: CalculateSimplifiedIncomeStatementInput,
): SimplifiedIncomeStatementResult {
  const salesNet = Money.fromString(input.salesNetPen);
  const purchasesNet = Money.fromString(input.purchasesNetPen);
  const operatingExpenses = Money.fromString(input.operatingExpensesPen);
  const grossMargin = salesNet.sub(purchasesNet);
  const netResult = grossMargin.sub(operatingExpenses);

  let resultStatus: IncomeStatementResultStatus = 'break_even';
  if (netResult.gt(Money.zero())) {
    resultStatus = 'profit';
  } else if (netResult.lt(Money.zero())) {
    resultStatus = 'loss';
  }

  return {
    salesNetPen: salesNet.toFixed(),
    purchasesNetPen: purchasesNet.toFixed(),
    grossMarginPen: grossMargin.toFixed(),
    operatingExpensesPen: operatingExpenses.toFixed(),
    netResultPen: netResult.toFixed(),
    resultStatus,
  };
}
