import { describe, expect, it } from 'vitest';
import {
  addDaysIsoDate,
  documentSign,
  formatDisplayDate,
  limaDayEndUtc,
  limaDayStartUtc,
  parseValidIsoDateUtc,
  signedMoney,
} from '../src/date-utils.js';
import { Money } from '../src/money.js';

describe('date-utils', () => {
  it('validates real calendar dates and rejects impossible ISO dates', () => {
    expect(parseValidIsoDateUtc('2024-02-29')).toBe(Date.UTC(2024, 1, 29));
    expect(() => parseValidIsoDateUtc('2026-02-31')).toThrow(RangeError);
    expect(() => parseValidIsoDateUtc('2026-04-31')).toThrow(RangeError);
    expect(() => parseValidIsoDateUtc('invalid')).toThrow(RangeError);
  });

  it('adds and subtracts days on valid ISO dates', () => {
    expect(addDaysIsoDate('2026-12-30', 2)).toBe('2027-01-01');
    expect(addDaysIsoDate('2026-01-01', -1)).toBe('2025-12-31');
    expect(() => addDaysIsoDate('2026-12-30', 1.5)).toThrow(RangeError);
  });

  it('computes Lima UTC boundaries and display formatting', () => {
    expect(limaDayStartUtc('2026-12-30').toISOString()).toBe('2026-12-30T05:00:00.000Z');
    expect(limaDayEndUtc('2026-12-30').toISOString()).toBe('2026-12-31T04:59:59.999Z');
    expect(formatDisplayDate('2026-12-30')).toBe('30/12/2026');
  });

  it('applies SUNAT voucher signs accurately', () => {
    expect(documentSign('07')).toBe(-1);
    expect(documentSign('01')).toBe(1);
    expect(documentSign('03')).toBe(1);
    const amount = Money.fromString('50.00');
    expect(signedMoney(amount, -1).toFixed()).toBe('-50.00');
    expect(signedMoney(amount, 1).toFixed()).toBe('50.00');
  });
});
