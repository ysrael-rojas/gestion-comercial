import { Decimal } from 'decimal.js';

export const MONEY_SCALE = 2;
export const MONEY_ROUNDING_HALF_UP = Decimal.ROUND_HALF_UP;
export const MONEY_ROUNDING_HALF_EVEN = Decimal.ROUND_HALF_EVEN;

export type MoneyRoundingMode = typeof Decimal.ROUND_HALF_UP | typeof Decimal.ROUND_HALF_EVEN;

const MONEY_STRING_REGEX = /^-?\d+(\.\d+)?$/;

/**
 * Representación opaca de dinero a 2 decimales respaldada por decimal.js.
 * Evita cualquier operación aritmética con float nativo de JavaScript.
 */
export class Money {
  private readonly value: Decimal;

  private constructor(value: Decimal, rounding: MoneyRoundingMode = MONEY_ROUNDING_HALF_UP) {
    this.value = value.toDecimalPlaces(MONEY_SCALE, rounding);
  }

  static zero(): Money {
    return new Money(new Decimal(0));
  }

  static fromString(raw: string, rounding: MoneyRoundingMode = MONEY_ROUNDING_HALF_UP): Money {
    const trimmed = raw.trim();
    if (!MONEY_STRING_REGEX.test(trimmed)) {
      throw new Error(`Invalid money string: "${raw}"`);
    }
    const parsed = new Decimal(trimmed);
    if (!parsed.isFinite()) {
      throw new Error(`Non-finite money value: "${raw}"`);
    }
    return new Money(parsed, rounding);
  }

  static fromDecimal(value: Decimal, rounding: MoneyRoundingMode = MONEY_ROUNDING_HALF_UP): Money {
    if (!value.isFinite()) {
      throw new Error('Non-finite Decimal passed to Money.fromDecimal');
    }
    return new Money(value, rounding);
  }

  add(other: Money): Money {
    return new Money(this.value.plus(other.value));
  }

  sub(other: Money): Money {
    return new Money(this.value.minus(other.value));
  }

  mul(factor: Decimal.Value, rounding: MoneyRoundingMode = MONEY_ROUNDING_HALF_UP): Money {
    return new Money(this.value.times(factor), rounding);
  }

  div(divisor: Decimal.Value, rounding: MoneyRoundingMode = MONEY_ROUNDING_HALF_UP): Money {
    const decDivisor = new Decimal(divisor);
    if (decDivisor.isZero()) {
      throw new Error('Division by zero in Money.div');
    }
    return new Money(this.value.dividedBy(decDivisor), rounding);
  }

  negate(): Money {
    return new Money(this.value.negated());
  }

  abs(): Money {
    return new Money(this.value.abs());
  }

  equals(other: Money): boolean {
    return this.value.equals(other.value);
  }

  gt(other: Money): boolean {
    return this.value.greaterThan(other.value);
  }

  gte(other: Money): boolean {
    return this.value.greaterThanOrEqualTo(other.value);
  }

  lt(other: Money): boolean {
    return this.value.lessThan(other.value);
  }

  lte(other: Money): boolean {
    return this.value.lessThanOrEqualTo(other.value);
  }

  isZero(): boolean {
    return this.value.isZero();
  }

  isPositive(): boolean {
    return this.value.greaterThan(0);
  }

  toFixed(): string {
    return this.value.toFixed(MONEY_SCALE);
  }

  toDecimal(): Decimal {
    return new Decimal(this.value);
  }
}

export function assertValidMoneyString(raw: string): string {
  Money.fromString(raw);
  return raw.trim();
}
