import { Decimal } from 'decimal.js';
import { MONEY_ROUNDING_HALF_UP, Money } from '../money.js';

// Ley N.° 29666 (16% IGV + 2% IPM), verificado 2026-12-01.
export const DEFAULT_IGV_RATE = '0.1800';

const EXCHANGE_RATE_REGEX = /^\d+(\.\d{1,4})?$/;

function toMoney(value: Money | string): Money {
  return typeof value === 'string' ? Money.fromString(value, MONEY_ROUNDING_HALF_UP) : value;
}

export function parseIgvRate(rate: string): Decimal {
  const trimmed = rate.trim();
  if (!/^\d+(\.\d{1,4})?$/.test(trimmed)) {
    throw new RangeError(`Invalid IGV rate format: "${rate}"`);
  }
  const dec = new Decimal(trimmed);
  if (!dec.isFinite() || dec.lt(0) || dec.gte(1)) {
    throw new RangeError(`IGV rate must be >= 0 and < 1: "${rate}"`);
  }
  return dec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/**
 * Deriva el valor de venta (subtotal sin IGV) a partir del total gravado.
 * Redondeo explícito a 2 decimales con ROUND_HALF_UP.
 */
export function valorDeVenta(total: Money | string, igvRate: string = DEFAULT_IGV_RATE): Money {
  const totalMoney = toMoney(total);
  if (totalMoney.lt(Money.zero())) {
    throw new RangeError('Total cannot be negative when calculating IGV');
  }
  const rate = parseIgvRate(igvRate);
  const divisor = new Decimal(1).plus(rate);
  return totalMoney.div(divisor, MONEY_ROUNDING_HALF_UP);
}

/**
 * Deriva el IGV a partir del total gravado como `total - valorDeVenta(total)`
 * para garantizar `subtotal + igvAmount === total` exactamente a 2 decimales.
 */
export function igvDesdeTotal(total: Money | string, igvRate: string = DEFAULT_IGV_RATE): Money {
  const totalMoney = toMoney(total);
  const subtotal = valorDeVenta(totalMoney, igvRate);
  return totalMoney.sub(subtotal);
}

/**
 * Calcula el total gravado a partir del valor de venta (subtotal sin IGV).
 */
export function totalDesdeValor(
  subtotal: Money | string,
  igvRate: string = DEFAULT_IGV_RATE,
): Money {
  const subtotalMoney = toMoney(subtotal);
  if (subtotalMoney.lt(Money.zero())) {
    throw new RangeError('Subtotal cannot be negative when calculating IGV');
  }
  const rate = parseIgvRate(igvRate);
  const multiplier = new Decimal(1).plus(rate);
  return subtotalMoney.mul(multiplier, MONEY_ROUNDING_HALF_UP);
}

export interface DeriveSaleAmountsInput {
  amount: Money | string;
  includesIgv: boolean;
  igvRate?: string;
  discountAmount?: Money | string;
  otherTaxesAmount?: Money | string;
}

export interface DerivedSaleAmounts {
  subtotal: string;
  discountAmount: string;
  igvRate: string;
  igvAmount: string;
  otherTaxesAmount: string;
  total: string;
}

/**
 * Deriva todos los importes contables de una venta desde el único campo `Total` (o valor sin IGV),
 * garantizando el invariante `subtotal - discountAmount + igvAmount + otherTaxesAmount === total`.
 */
export function deriveSaleAmounts(input: DeriveSaleAmountsInput): DerivedSaleAmounts {
  const amountMoney = toMoney(input.amount);
  const discountMoney = input.discountAmount ? toMoney(input.discountAmount) : Money.zero();
  const otherTaxesMoney = input.otherTaxesAmount ? toMoney(input.otherTaxesAmount) : Money.zero();
  const rateDec = parseIgvRate(input.igvRate ?? DEFAULT_IGV_RATE);
  const normalizedRate = rateDec.toFixed(4);

  if (amountMoney.lt(Money.zero())) {
    throw new RangeError('Sale amount cannot be negative');
  }
  if (discountMoney.lt(Money.zero()) || otherTaxesMoney.lt(Money.zero())) {
    throw new RangeError('Discount and other taxes cannot be negative');
  }

  let subtotalMoney: Money;
  let igvMoney: Money;
  let totalMoney: Money;

  if (input.includesIgv) {
    totalMoney = amountMoney;
    const taxableGross = totalMoney.sub(otherTaxesMoney);
    if (taxableGross.lt(Money.zero())) {
      throw new RangeError('Other taxes cannot exceed total amount');
    }
    const netBase = valorDeVenta(taxableGross, normalizedRate);
    igvMoney = taxableGross.sub(netBase);
    subtotalMoney = netBase.add(discountMoney);
  } else {
    subtotalMoney = amountMoney;
    const netBase = subtotalMoney.sub(discountMoney);
    if (netBase.lt(Money.zero())) {
      throw new RangeError('Discount cannot exceed subtotal');
    }
    const taxableGross = totalDesdeValor(netBase, normalizedRate);
    igvMoney = taxableGross.sub(netBase);
    totalMoney = taxableGross.add(otherTaxesMoney);
  }

  const checkTotal = subtotalMoney.sub(discountMoney).add(igvMoney).add(otherTaxesMoney);
  if (!checkTotal.equals(totalMoney)) {
    throw new Error(
      `IGV derivation invariant violated: ${subtotalMoney.toFixed()} - ${discountMoney.toFixed()} + ${igvMoney.toFixed()} + ${otherTaxesMoney.toFixed()} !== ${totalMoney.toFixed()}`,
    );
  }

  return {
    subtotal: subtotalMoney.toFixed(),
    discountAmount: discountMoney.toFixed(),
    igvRate: normalizedRate,
    igvAmount: igvMoney.toFixed(),
    otherTaxesAmount: otherTaxesMoney.toFixed(),
    total: totalMoney.toFixed(),
  };
}

export function parseExchangeRate(raw: string): string {
  const trimmed = raw.trim();
  if (!EXCHANGE_RATE_REGEX.test(trimmed)) {
    throw new RangeError(`Invalid exchange rate format: "${raw}"`);
  }
  const dec = new Decimal(trimmed);
  if (!dec.isFinite() || dec.lte(0)) {
    throw new RangeError(`Exchange rate must be greater than zero: "${raw}"`);
  }
  return dec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
}

export function convertToPen(amount: Money | string, exchangeRate: string): Money {
  const amountMoney = toMoney(amount);
  const normalizedRate = parseExchangeRate(exchangeRate);
  return amountMoney.mul(normalizedRate, MONEY_ROUNDING_HALF_UP);
}

/**
 * Convierte un importe a soles (PEN) de forma estricta:
 * - PEN: devuelve el mismo importe sin conversión.
 * - USD: exige tipo de cambio válido (> 0); jamás hace fallback silencioso 1:1.
 * - Cualquier otra moneda: lanza error de dominio.
 */
export function convertToPenStrict(
  amount: Money | string,
  currency: string,
  exchangeRate: string | null | undefined,
): Money {
  const amountMoney = toMoney(amount);
  const normalizedCurrency = currency.trim().toUpperCase();

  if (normalizedCurrency === 'PEN') {
    return amountMoney;
  }

  if (normalizedCurrency === 'USD') {
    if (!exchangeRate || exchangeRate.trim().length === 0) {
      throw new RangeError(
        'Se requiere un tipo de cambio válido para convertir un importe en USD a PEN.',
      );
    }
    return convertToPen(amountMoney, exchangeRate);
  }

  throw new RangeError(`Moneda no soportada para conversión a PEN: "${currency}"`);
}
