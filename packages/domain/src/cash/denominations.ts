import { Money } from '../money.js';

export const PEN_BILL_DENOMINATIONS = ['200', '100', '50', '20', '10'] as const;
export const PEN_COIN_DENOMINATIONS = ['5', '2', '1', '0.50', '0.20', '0.10'] as const;

export type PenBillDenomination = (typeof PEN_BILL_DENOMINATIONS)[number];
export type PenCoinDenomination = (typeof PEN_COIN_DENOMINATIONS)[number];

export interface DenominationCounts {
  billetes: Record<PenBillDenomination, number>;
  monedas: Record<PenCoinDenomination, number>;
}

export type CashDifferenceStatus = 'match' | 'shortage' | 'surplus';

export interface DenominationTotals {
  billsTotal: Money;
  coinsTotal: Money;
  total: Money;
}

export interface CashDifferenceResult {
  difference: Money;
  absoluteDifference: Money;
  status: CashDifferenceStatus;
}

export function createEmptyDenominationCounts(): DenominationCounts {
  return {
    billetes: {
      '200': 0,
      '100': 0,
      '50': 0,
      '20': 0,
      '10': 0,
    },
    monedas: {
      '5': 0,
      '2': 0,
      '1': 0,
      '0.50': 0,
      '0.20': 0,
      '0.10': 0,
    },
  };
}

function parseGroupCounts<K extends string>(
  rawGroup: unknown,
  allowedKeys: readonly K[],
  groupName: string,
): Record<K, number> {
  if (rawGroup === undefined) {
    const empty: Partial<Record<K, number>> = {};
    for (const key of allowedKeys) {
      empty[key] = 0;
    }
    return empty as Record<K, number>;
  }

  if (typeof rawGroup !== 'object' || rawGroup === null || Array.isArray(rawGroup)) {
    throw new Error(`Invalid ${groupName} denomination group.`);
  }

  const allowedSet = new Set<string>(allowedKeys);
  const record = rawGroup as Record<string, unknown>;

  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) {
      throw new Error(`Unknown ${groupName} denomination: "${key}".`);
    }
  }

  const normalized: Partial<Record<K, number>> = {};
  for (const key of allowedKeys) {
    const rawCount = record[key];
    if (rawCount === undefined) {
      normalized[key] = 0;
      continue;
    }
    if (
      typeof rawCount !== 'number' ||
      !Number.isFinite(rawCount) ||
      !Number.isInteger(rawCount) ||
      rawCount < 0
    ) {
      throw new Error(`Invalid count for ${groupName} denomination "${key}".`);
    }
    normalized[key] = rawCount;
  }

  return normalized as Record<K, number>;
}

/**
 * Valida y normaliza un objeto de conteo de billetes y monedas PEN.
 * Rechaza cantidades negativas, decimales, no finitas o denominaciones desconocidas.
 */
export function normalizeDenominationCounts(input: unknown): DenominationCounts {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('Denomination counts must be an object.');
  }

  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== 'billetes' && key !== 'monedas') {
      throw new Error(`Unknown denomination group: "${key}".`);
    }
  }

  return {
    billetes: parseGroupCounts(record.billetes, PEN_BILL_DENOMINATIONS, 'billetes'),
    monedas: parseGroupCounts(record.monedas, PEN_COIN_DENOMINATIONS, 'monedas'),
  };
}

/**
 * Suma exacta de billetes y monedas PEN utilizando Money/decimal.js.
 */
export function calculateDenominationTotal(counts: DenominationCounts): DenominationTotals {
  const normalized = normalizeDenominationCounts(counts);

  let billsTotal = Money.zero();
  for (const denom of PEN_BILL_DENOMINATIONS) {
    const count = normalized.billetes[denom];
    if (count > 0) {
      billsTotal = billsTotal.add(Money.fromString(denom).mul(count));
    }
  }

  let coinsTotal = Money.zero();
  for (const denom of PEN_COIN_DENOMINATIONS) {
    const count = normalized.monedas[denom];
    if (count > 0) {
      coinsTotal = coinsTotal.add(Money.fromString(denom).mul(count));
    }
  }

  return {
    billsTotal,
    coinsTotal,
    total: billsTotal.add(coinsTotal),
  };
}

/**
 * Calcula difference = counted - expected y clasifica coincidencia, faltante o sobrante.
 */
export function calculateCashDifference(expected: Money, counted: Money): CashDifferenceResult {
  const difference = counted.sub(expected);
  const absoluteDifference = difference.abs();

  if (difference.isZero()) {
    return { difference, absoluteDifference, status: 'match' };
  }

  return {
    difference,
    absoluteDifference,
    status: difference.isPositive() ? 'surplus' : 'shortage',
  };
}
