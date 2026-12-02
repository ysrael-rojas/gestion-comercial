import { describe, expect, it } from 'vitest';
import { assertValidRuc, computeRucCheckDigit, isValidRuc } from '../src/validators/ruc.js';

describe('RUC mod-11 validation', () => {
  it('accepts valid SUNAT RUC numbers across valid prefixes (10, 15, 16, 17, 20)', () => {
    const validBases = ['1041234567', '1512345678', '1612345678', '1712345678', '2010007097'];
    for (const base of validBases) {
      const checkDigit = computeRucCheckDigit(base);
      const ruc = `${base}${checkDigit}`;
      expect(isValidRuc(ruc)).toBe(true);
    }

    expect(isValidRuc('20100070970')).toBe(true);
    expect(isValidRuc('20100128056')).toBe(true);
    expect(isValidRuc('20131312955')).toBe(true); // SUNAT
    expect(isValidRuc('10412345679')).toBe(true);
    expect(assertValidRuc(' 20100070970 ')).toBe('20100070970');
  });

  it('handles mod-11 edge cases where remainder === 10 -> 0 and remainder === 11 -> 1', () => {
    // 2010007097 -> weighted sum mod 11 = 1 -> remainder = 11 - 1 = 10 -> check digit 0
    expect(computeRucCheckDigit('2010007097')).toBe(0);
    expect(isValidRuc('20100070970')).toBe(true);

    // Find a 10-digit base with sum % 11 === 0 (remainder = 11 -> check digit 1)
    let rem11Base: string | undefined;
    for (let n = 0; n < 100; n += 1) {
      const candidate = `20000000${String(n).padStart(2, '0')}`;
      if (computeRucCheckDigit(candidate) === 1) {
        const lastTwo = candidate.slice(-2);
        const tailSum = Number(lastTwo[0]) * 3 + Number(lastTwo[1]) * 2;
        // 2*5 + 0*4 = 10; 10 + tailSum === 22 (sum % 11 === 0)
        if ((10 + tailSum) % 11 === 0) {
          rem11Base = candidate;
          break;
        }
      }
    }
    expect(rem11Base).toBeDefined();
    expect(isValidRuc(`${rem11Base}1`)).toBe(true);
    expect(isValidRuc(`${rem11Base}0`)).toBe(false);
  });

  it('rejects bad check digits, invalid prefixes, and malformed inputs', () => {
    expect(isValidRuc('20100070971')).toBe(false);
    expect(isValidRuc('30100070970')).toBe(false);
    expect(isValidRuc('11100070970')).toBe(false);
    expect(isValidRuc('21100070970')).toBe(false);
    expect(isValidRuc('2010007097')).toBe(false);
    expect(isValidRuc('201000709701')).toBe(false);
    expect(isValidRuc('2010007097A')).toBe(false);
    expect(() => computeRucCheckDigit('123')).toThrow();
    expect(() => assertValidRuc('20100070979')).toThrow();
  });
});
