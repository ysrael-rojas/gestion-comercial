import { describe, expect, it } from 'vitest';
import {
  assertValidSeriesCodeForType,
  formatCorrelativo,
  formatVoucherId,
  isValidSeriesCodeForType,
  MAX_CORRELATIVO,
  nextCorrelativo,
  parseVoucherId,
} from '../src/voucher.js';

describe('voucher domain rules', () => {
  it('computes próximo = lastUsed + 1', () => {
    expect(nextCorrelativo(0, 1)).toBe(1);
    expect(nextCorrelativo(41, 42)).toBe(42);
    expect(nextCorrelativo(42, 1)).toBe(43);
  });

  it('rejects invalid starting/lastUsed combinations', () => {
    expect(() => nextCorrelativo(10, 15)).toThrow();
    expect(() => nextCorrelativo(-1, 1)).toThrow();
    expect(() => nextCorrelativo(0, 0)).toThrow();
    expect(() => nextCorrelativo(MAX_CORRELATIVO, 1)).toThrow();
  });

  it('formats and parses SUNAT voucher identifiers', () => {
    expect(formatCorrelativo(42)).toBe('00000042');
    expect(formatVoucherId('f001', 42)).toBe('F001-00000042');
    expect(parseVoucherId('b002-00000105')).toEqual({
      series: 'B002',
      correlativo: 105,
    });
    expect(parseVoucherId('F001-42')).toEqual({
      series: 'F001',
      correlativo: 42,
    });
    expect(() => parseVoucherId('F001-00000000')).toThrow();
    expect(() => parseVoucherId('F01-00000001')).toThrow();
  });

  it('validates SUNAT series prefix by voucher type', () => {
    expect(isValidSeriesCodeForType('01', 'f001')).toBe(true);
    expect(isValidSeriesCodeForType('01', 'B001')).toBe(false);
    expect(isValidSeriesCodeForType('03', 'B001')).toBe(true);
    expect(isValidSeriesCodeForType('03', 'F001')).toBe(false);
    expect(isValidSeriesCodeForType('07', 'FC01')).toBe(true);
    expect(isValidSeriesCodeForType('08', 'BC01')).toBe(true);
    expect(isValidSeriesCodeForType('12', 'T001')).toBe(true);
    expect(assertValidSeriesCodeForType('01', ' f002 ')).toBe('F002');
    expect(() => assertValidSeriesCodeForType('03', 'F001')).toThrow();
  });
});
