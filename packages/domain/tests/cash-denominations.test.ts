import { describe, expect, it } from 'vitest';
import {
  calculateCashDifference,
  calculateDenominationTotal,
  createEmptyDenominationCounts,
  Money,
  normalizeDenominationCounts,
  PEN_BILL_DENOMINATIONS,
  PEN_COIN_DENOMINATIONS,
} from '../src/index.js';

describe('PEN cash denominations & difference rules', () => {
  it('exposes the exact Peruvian sol bill and coin denominations', () => {
    expect(PEN_BILL_DENOMINATIONS).toEqual(['200', '100', '50', '20', '10']);
    expect(PEN_COIN_DENOMINATIONS).toEqual(['5', '2', '1', '0.50', '0.20', '0.10']);
  });

  it('returns zero totals for empty counts', () => {
    const empty = createEmptyDenominationCounts();
    const totals = calculateDenominationTotal(empty);
    expect(totals.billsTotal.toFixed()).toBe('0.00');
    expect(totals.coinsTotal.toFixed()).toBe('0.00');
    expect(totals.total.toFixed()).toBe('0.00');
  });

  it('sums bills and decimal coins accurately without floating point drift', () => {
    // 200×2 (400) + 100×8 (800) + 50×3 (150) + 20×5 (100) = 1450.00
    // Monedas: 5×1 (5) + 2×2 (4) + 1×3 (3) + 0.50×3 (1.50) + 0.20×7 (1.40) + 0.10×3 (0.30) = 15.20
    const counts = normalizeDenominationCounts({
      billetes: { '200': 2, '100': 8, '50': 3, '20': 5, '10': 0 },
      monedas: { '5': 1, '2': 2, '1': 3, '0.50': 3, '0.20': 7, '0.10': 3 },
    });

    const totals = calculateDenominationTotal(counts);
    expect(totals.billsTotal.toFixed()).toBe('1450.00');
    expect(totals.coinsTotal.toFixed()).toBe('15.20');
    expect(totals.total.toFixed()).toBe('1465.20');
  });

  it('defaults omitted valid denominations to zero during normalization', () => {
    const counts = normalizeDenominationCounts({
      billetes: { '100': 2 },
      monedas: { '0.10': 5 },
    });
    expect(counts.billetes['200']).toBe(0);
    expect(counts.billetes['100']).toBe(2);
    expect(counts.monedas['0.10']).toBe(5);
    expect(calculateDenominationTotal(counts).total.toFixed()).toBe('200.50');
  });

  it('rejects negative, fractional, NaN, or unknown denominations', () => {
    expect(() =>
      normalizeDenominationCounts({
        billetes: { '200': -1 },
        monedas: {},
      }),
    ).toThrow();

    expect(() =>
      normalizeDenominationCounts({
        billetes: { '100': 1.5 },
        monedas: {},
      }),
    ).toThrow();

    expect(() =>
      normalizeDenominationCounts({
        billetes: { '500': 1 },
        monedas: {},
      }),
    ).toThrow();

    expect(() =>
      normalizeDenominationCounts({
        billetes: {},
        monedas: { '0.05': 2 },
      }),
    ).toThrow();

    expect(() =>
      normalizeDenominationCounts({
        billetes: {},
        monedas: {},
        extra: {},
      }),
    ).toThrow();
  });

  it('classifies match, shortage, and surplus accurately', () => {
    const match = calculateCashDifference(Money.fromString('1450.00'), Money.fromString('1450.00'));
    expect(match.status).toBe('match');
    expect(match.difference.toFixed()).toBe('0.00');
    expect(match.absoluteDifference.toFixed()).toBe('0.00');

    const shortage = calculateCashDifference(
      Money.fromString('1450.00'),
      Money.fromString('1430.00'),
    );
    expect(shortage.status).toBe('shortage');
    expect(shortage.difference.toFixed()).toBe('-20.00');
    expect(shortage.absoluteDifference.toFixed()).toBe('20.00');

    const surplus = calculateCashDifference(
      Money.fromString('1450.00'),
      Money.fromString('1462.50'),
    );
    expect(surplus.status).toBe('surplus');
    expect(surplus.difference.toFixed()).toBe('12.50');
    expect(surplus.absoluteDifference.toFixed()).toBe('12.50');
  });
});
