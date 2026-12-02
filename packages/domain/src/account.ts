import { Money } from './money.js';

export const ACCOUNT_KINDS = ['cash_box', 'bank', 'wallet', 'card'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const LEDGER_DIRECTIONS = ['in', 'out'] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];

export const LEDGER_SOURCE_TYPES = ['payment', 'cash_session', 'adjustment', 'manual'] as const;
export type LedgerSourceType = (typeof LEDGER_SOURCE_TYPES)[number];

export const CURRENCIES = ['PEN', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export function normalizeCci(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export function isValidCci(raw: string): boolean {
  const normalized = normalizeCci(raw);
  return /^\d{20}$/.test(normalized);
}

export function assertValidCci(raw: string): string {
  const normalized = normalizeCci(raw);
  if (!isValidCci(normalized)) {
    throw new RangeError(`El CCI debe tener exactamente 20 dígitos numéricos: "${raw}"`);
  }
  return normalized;
}

export function computeDerivedBalance(
  openingBalance: string,
  entries: ReadonlyArray<{ direction: LedgerDirection; amount: string }>,
): Money {
  let balance = Money.fromString(openingBalance);

  for (const entry of entries) {
    const entryAmount = Money.fromString(entry.amount);
    balance = entry.direction === 'in' ? balance.add(entryAmount) : balance.sub(entryAmount);
  }

  return balance;
}
