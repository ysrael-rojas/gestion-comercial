import { describe, expect, it } from 'vitest';
import {
  calculateAgingSummary,
  calculateMonthlyIgv,
  calculateRmtRentAdvance,
  calculateSimplifiedIncomeStatement,
  classifyAgingBucket,
  DEFAULT_UIT_2026_PEN,
  diffCalendarDays,
  type LegalThresholdRuleInput,
  resolveActiveUit,
  resolveReportDateRange,
} from '../src/index.js';

describe('Slice 10 domain formulas: reports, aging, IGV, RMT rent advance, income statement', () => {
  it('resolves report date presets including leap-year February and January last_month', () => {
    expect(resolveReportDateRange({ preset: 'today', referenceDate: '2026-03-15' })).toEqual({
      preset: 'today',
      from: '2026-03-15',
      to: '2026-03-15',
    });

    expect(resolveReportDateRange({ preset: 'yesterday', referenceDate: '2026-03-01' })).toEqual({
      preset: 'yesterday',
      from: '2026-02-28',
      to: '2026-02-28',
    });

    expect(resolveReportDateRange({ preset: 'this_month', referenceDate: '2026-03-15' })).toEqual({
      preset: 'this_month',
      from: '2026-03-01',
      to: '2026-03-15',
    });

    expect(resolveReportDateRange({ preset: 'last_month', referenceDate: '2024-03-10' })).toEqual({
      preset: 'last_month',
      from: '2024-02-01',
      to: '2024-02-29',
    });

    expect(resolveReportDateRange({ preset: 'last_month', referenceDate: '2026-01-20' })).toEqual({
      preset: 'last_month',
      from: '2025-12-01',
      to: '2025-12-31',
    });

    expect(() =>
      resolveReportDateRange({ preset: 'custom', from: '2026-05-10', to: '2026-05-01' }),
    ).toThrow();
  });

  it('computes calendar day differences and exact aging bucket boundaries (0-30, 31-60, 61-90, 90+)', () => {
    expect(diffCalendarDays('2026-03-01', '2026-03-31')).toBe(30);
    expect(diffCalendarDays('2026-04-05', '2026-03-31')).toBe(-5);

    expect(classifyAgingBucket(-10)).toBe('0-30');
    expect(classifyAgingBucket(0)).toBe('0-30');
    expect(classifyAgingBucket(30)).toBe('0-30');
    expect(classifyAgingBucket(31)).toBe('31-60');
    expect(classifyAgingBucket(60)).toBe('31-60');
    expect(classifyAgingBucket(61)).toBe('61-90');
    expect(classifyAgingBucket(90)).toBe('61-90');
    expect(classifyAgingBucket(91)).toBe('90+');

    const summary = calculateAgingSummary(
      [
        { pendingPen: '100.00', dueDate: '2026-12-10' }, // -7 days (por vencer -> current + 0-30)
        { pendingPen: '200.00', dueDate: '2026-11-03' }, // 30 days overdue -> 0-30
        { pendingPen: '300.00', dueDate: '2026-11-02' }, // 31 days overdue -> 31-60
        { pendingPen: '400.00', dueDate: '2026-10-03' }, // 61 days overdue -> 61-90
        { pendingPen: '500.00', dueDate: '2026-09-03' }, // 91 days overdue -> 90+
        { pendingPen: '0.00', dueDate: '2026-01-01' }, // settled / zero -> ignored
      ],
      '2026-12-03',
    );

    expect(summary.totalPendingPen).toBe('1500.00');
    expect(summary.currentPen).toBe('100.00');
    expect(summary.overduePen).toBe('1400.00');
    expect(summary.overdueCount).toBe(4);
    expect(summary.totalCount).toBe(5);
    expect(summary.buckets).toEqual([
      { bucket: '0-30', amountPen: '300.00', count: 2 },
      { bucket: '31-60', amountPen: '300.00', count: 1 },
      { bucket: '61-90', amountPen: '400.00', count: 1 },
      { bucket: '90+', amountPen: '500.00', count: 1 },
    ]);
  });

  it('computes monthly IGV payable, in-favor, and zero states accurately in Decimal', () => {
    expect(
      calculateMonthlyIgv({
        salesIgvPen: '1800.15',
        purchasesValidIgvPen: '540.05',
        purchasesNonDeductibleIgvPen: '120.00',
      }),
    ).toEqual({
      salesIgvPen: '1800.15',
      purchasesValidIgvPen: '540.05',
      purchasesNonDeductibleIgvPen: '120.00',
      netIgvPen: '1260.10',
      amountToPayPen: '1260.10',
      favorBalancePen: '0.00',
      status: 'payable',
    });

    expect(
      calculateMonthlyIgv({
        salesIgvPen: '300.00',
        purchasesValidIgvPen: '450.25',
      }),
    ).toEqual({
      salesIgvPen: '300.00',
      purchasesValidIgvPen: '450.25',
      purchasesNonDeductibleIgvPen: '0.00',
      netIgvPen: '-150.25',
      amountToPayPen: '0.00',
      favorBalancePen: '150.25',
      status: 'in_favor',
    });

    expect(
      calculateMonthlyIgv({
        salesIgvPen: '500.00',
        purchasesValidIgvPen: '500.00',
      }),
    ).toMatchObject({
      netIgvPen: '0.00',
      amountToPayPen: '0.00',
      favorBalancePen: '0.00',
      status: 'zero',
    });
  });

  it('resolves active UIT by date and computes RMT rent advance at 1.0% vs 1.5% across 300 UIT boundary', () => {
    const thresholds: LegalThresholdRuleInput[] = [
      {
        kind: 'uit',
        amount: '5350.00',
        currency: 'PEN',
        validFrom: '2025-01-01',
        validTo: '2025-12-31',
        legalReference: 'D.S. N.° 260-2024-EF',
      },
      {
        kind: 'uit',
        amount: '5500.00',
        currency: 'PEN',
        validFrom: '2026-01-01',
        validTo: null,
        legalReference: 'D.S. N.° 301-2025-EF',
      },
    ];

    expect(resolveActiveUit(thresholds, '2025-11-15').amountPen).toBe('5350.00');
    expect(resolveActiveUit(thresholds, '2026-12-03').amountPen).toBe('5500.00');
    expect(resolveActiveUit([], '2026-12-03').amountPen).toBe(DEFAULT_UIT_2026_PEN);

    // Exactamente 300 UIT = S/ 1,650,000.00 -> sigue en 1%
    const atLimit = calculateRmtRentAdvance({
      periodNetIncomePen: '10000.50',
      annualNetIncomePen: '1650000.00',
      uitValuePen: '5500.00',
    });
    expect(atLimit).toEqual({
      uitValuePen: '5500.00',
      uitLimit: 300,
      thresholdPen: '1650000.00',
      annualNetIncomePen: '1650000.00',
      periodNetIncomePen: '10000.50',
      exceedsLimit: false,
      appliedRate: '0.0100',
      appliedRatePercent: '1%',
      advancePaymentPen: '100.01', // 10000.50 * 0.01 = 100.005 -> ROUND_HALF_UP = 100.01
      tier: 'up_to_300_uit',
    });

    // Un céntimo sobre 300 UIT -> pasa a 1.5%
    const overLimit = calculateRmtRentAdvance({
      periodNetIncomePen: '10000.00',
      annualNetIncomePen: '1650000.01',
      uitValuePen: '5500.00',
    });
    expect(overLimit).toMatchObject({
      exceedsLimit: true,
      appliedRate: '0.0150',
      appliedRatePercent: '1.5%',
      advancePaymentPen: '150.00',
      tier: 'over_300_uit',
    });

    expect(() =>
      calculateRmtRentAdvance({
        periodNetIncomePen: '10000.00',
        annualNetIncomePen: '10000.00',
        uitValuePen: '5500.00',
        reducedRate: '-0.01',
      }),
    ).toThrow(RangeError);
    expect(() =>
      calculateRmtRentAdvance({
        periodNetIncomePen: '10000.00',
        annualNetIncomePen: '2000000.00',
        uitValuePen: '5500.00',
        exceededRate: '1.00',
      }),
    ).toThrow(RangeError);
  });

  it('computes simplified income statement profit, loss, and break-even', () => {
    expect(
      calculateSimplifiedIncomeStatement({
        salesNetPen: '12000.00',
        purchasesNetPen: '7000.00',
        operatingExpensesPen: '1250.45',
      }),
    ).toEqual({
      salesNetPen: '12000.00',
      purchasesNetPen: '7000.00',
      grossMarginPen: '5000.00',
      operatingExpensesPen: '1250.45',
      netResultPen: '3749.55',
      resultStatus: 'profit',
    });

    expect(
      calculateSimplifiedIncomeStatement({
        salesNetPen: '3000.00',
        purchasesNetPen: '2500.00',
        operatingExpensesPen: '900.00',
      }),
    ).toMatchObject({
      grossMarginPen: '500.00',
      netResultPen: '-400.00',
      resultStatus: 'loss',
    });

    expect(
      calculateSimplifiedIncomeStatement({
        salesNetPen: '5000.00',
        purchasesNetPen: '4000.00',
        operatingExpensesPen: '1000.00',
      }),
    ).toMatchObject({
      netResultPen: '0.00',
      resultStatus: 'break_even',
    });
  });
});
