import { describe, expect, it } from 'vitest';
import { assertValidRuc, isValidRuc } from '../src/ruc.js';

describe('RUC mod-11 validation', () => {
  it('accepts valid SUNAT RUC numbers', () => {
    expect(isValidRuc('20100070970')).toBe(true);
    expect(isValidRuc('20100128056')).toBe(true);
    expect(isValidRuc('10412345679')).toBe(true);
    expect(assertValidRuc(' 20100070970 ')).toBe('20100070970');
  });

  it('rejects bad check digits, bad prefixes, and malformed inputs', () => {
    expect(isValidRuc('20100070971')).toBe(false);
    expect(isValidRuc('30100070970')).toBe(false);
    expect(isValidRuc('2010007097')).toBe(false);
    expect(isValidRuc('2010007097A')).toBe(false);
    expect(() => assertValidRuc('20100070979')).toThrow();
  });
});
