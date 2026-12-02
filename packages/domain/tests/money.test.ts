import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  assertValidMoneyString,
  MONEY_ROUNDING_HALF_EVEN,
  MONEY_ROUNDING_HALF_UP,
  Money,
} from '../src/money.js';

describe('Money', () => {
  it('avoids native IEEE-754 float drift for 0.1 + 0.2', () => {
    const a = Money.fromString('0.1');
    const b = Money.fromString('0.2');
    expect(a.add(b).toFixed()).toBe('0.30');
  });

  it('supports explicit rounding modes', () => {
    const d = new Decimal('10.005');
    expect(Money.fromDecimal(d, MONEY_ROUNDING_HALF_UP).toFixed()).toBe('10.01');
    expect(Money.fromDecimal(d, MONEY_ROUNDING_HALF_EVEN).toFixed()).toBe('10.00');
  });

  it('performs exact subtraction, multiplication and division', () => {
    const total = Money.fromString('118.00');
    const subtotal = total.div('1.18', MONEY_ROUNDING_HALF_UP);
    const igv = total.sub(subtotal);
    expect(subtotal.toFixed()).toBe('100.00');
    expect(igv.toFixed()).toBe('18.00');
    expect(subtotal.mul('1.18').equals(total)).toBe(true);
  });

  it('rejects malformed or non-numeric strings', () => {
    expect(() => Money.fromString('')).toThrow();
    expect(() => Money.fromString('12.34.56')).toThrow();
    expect(() => Money.fromString('abc')).toThrow();
    expect(() => assertValidMoneyString('NaN')).toThrow();
  });

  it('rejects division by zero', () => {
    expect(() => Money.fromString('10.00').div('0')).toThrow();
  });
});
