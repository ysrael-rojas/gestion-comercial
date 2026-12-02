import { describe, expect, it } from 'vitest';
import { assertValidCci, computeDerivedBalance, isValidCci, normalizeCci } from '../src/account.js';

describe('account and ledger domain rules', () => {
  it('validates and normalizes 20-digit Peruvian CCI', () => {
    expect(normalizeCci('002-191-001234567890-12')).toBe('00219100123456789012');
    expect(isValidCci('00219100123456789012')).toBe(true);
    expect(isValidCci('002-191-001234567890-12')).toBe(true);
    expect(isValidCci('0021910012345678901')).toBe(false);
    expect(isValidCci('0021910012345678901A')).toBe(false);
    expect(assertValidCci('002 191 001234567890 12')).toBe('00219100123456789012');
    expect(() => assertValidCci('1234')).toThrow();
  });

  it('derives exact account balance without float precision drift', () => {
    const balance = computeDerivedBalance('200.00', [
      { direction: 'out', amount: '50.00' },
      { direction: 'in', amount: '0.10' },
      { direction: 'in', amount: '0.20' },
    ]);
    expect(balance.toFixed()).toBe('150.30');
  });
});
