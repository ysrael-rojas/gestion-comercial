import { describe, expect, it } from 'vitest';
import {
  assertInstallmentsSumEqualsTotal,
  buildInstallmentSchedule,
  buildInstallmentScheduleByDueDate,
  splitIntoInstallments,
} from '../src/installments.js';
import { Money } from '../src/money.js';

describe('installments exact splitting & schedule', () => {
  it('splits amounts evenly without losing cents by absorbing remainder into the last installment', () => {
    const threeOf100 = splitIntoInstallments('100.00', 3);
    expect(threeOf100).toEqual(['33.33', '33.33', '33.34']);
    expect(
      threeOf100.reduce((acc, part) => acc.add(Money.fromString(part)), Money.zero()).toFixed(),
    ).toBe('100.00');

    const threeOf10 = splitIntoInstallments('10.00', 3);
    expect(threeOf10).toEqual(['3.33', '3.33', '3.34']);

    const twoOf200 = splitIntoInstallments('200.00', 2);
    expect(twoOf200).toEqual(['100.00', '100.00']);

    const threeOf5Cents = splitIntoInstallments('0.05', 3);
    expect(threeOf5Cents).toEqual(['0.01', '0.01', '0.03']);
    expect(
      threeOf5Cents.reduce((acc, part) => acc.add(Money.fromString(part)), Money.zero()).toFixed(),
    ).toBe('0.05');
  });

  it('rejects invalid totals and installment counts', () => {
    expect(() => splitIntoInstallments('0.02', 3)).toThrow(RangeError);
    expect(() => splitIntoInstallments('0.00', 1)).toThrow(RangeError);
    expect(() => splitIntoInstallments('-5.00', 2)).toThrow(RangeError);
    expect(() => splitIntoInstallments('100.00', 0)).toThrow(RangeError);
    expect(() => splitIntoInstallments('100.00', 61)).toThrow(RangeError);
  });

  it('builds a schedule with consecutive UTC dates and validates exact sums', () => {
    const schedule = buildInstallmentSchedule({
      total: '100.00',
      count: 3,
      firstDueDate: '2026-12-03',
      intervalDays: 15,
    });

    expect(schedule).toEqual([
      { installmentNumber: 1, dueDate: '2026-12-03', amount: '33.33' },
      { installmentNumber: 2, dueDate: '2026-12-18', amount: '33.33' },
      { installmentNumber: 3, dueDate: '2027-01-02', amount: '33.34' },
    ]);

    expect(() => assertInstallmentsSumEqualsTotal('100.00', schedule)).not.toThrow();
    expect(() => assertInstallmentsSumEqualsTotal('100.01', schedule)).toThrow(RangeError);
  });

  it('distributes installments evenly up to finalDueDate and validates date order', () => {
    const single = buildInstallmentScheduleByDueDate({
      total: '150.00',
      count: 1,
      issueDate: '2026-12-01',
      finalDueDate: '2026-12-31',
    });
    expect(single).toEqual([{ installmentNumber: 1, dueDate: '2026-12-31', amount: '150.00' }]);

    const three = buildInstallmentScheduleByDueDate({
      total: '100.00',
      count: 3,
      issueDate: '2026-12-01',
      finalDueDate: '2026-12-31',
    });
    expect(three).toEqual([
      { installmentNumber: 1, dueDate: '2026-12-11', amount: '33.33' },
      { installmentNumber: 2, dueDate: '2026-12-21', amount: '33.33' },
      { installmentNumber: 3, dueDate: '2026-12-31', amount: '33.34' },
    ]);

    const sameDay = buildInstallmentScheduleByDueDate({
      total: '50.00',
      count: 2,
      issueDate: '2026-12-15',
      finalDueDate: '2026-12-15',
    });
    expect(sameDay).toEqual([
      { installmentNumber: 1, dueDate: '2026-12-15', amount: '25.00' },
      { installmentNumber: 2, dueDate: '2026-12-15', amount: '25.00' },
    ]);

    expect(() =>
      buildInstallmentScheduleByDueDate({
        total: '100.00',
        count: 2,
        issueDate: '2026-12-15',
        finalDueDate: '2026-12-14',
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildInstallmentSchedule({
        total: '100.00',
        count: 1,
        firstDueDate: '2026-02-31',
      }),
    ).toThrow(RangeError);
  });
});
