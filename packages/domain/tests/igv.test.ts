import { describe, expect, it } from 'vitest';
import {
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  igvDesdeTotal,
  Money,
  parseExchangeRate,
  SUNAT_VOUCHER_TYPES,
  totalDesdeValor,
  VOUCHER_TYPES,
  valorDeVenta,
} from '../src/index.js';

describe('SUNAT Catálogo 01 voucher types', () => {
  it('defines all expected Catálogo 01 codes and RUC requirements', () => {
    expect(VOUCHER_TYPES).toEqual(['01', '03', '07', '08', '12']);
    expect(SUNAT_VOUCHER_TYPES['01'].requiresRuc).toBe(true);
    expect(SUNAT_VOUCHER_TYPES['03'].requiresRuc).toBe(false);
    expect(SUNAT_VOUCHER_TYPES['07'].label).toBe('Nota de crédito');
    expect(SUNAT_VOUCHER_TYPES['08'].label).toBe('Nota de débito');
    expect(SUNAT_VOUCHER_TYPES['12'].label).toBe('Ticket');
  });
});

describe('IGV derivation in Decimal (ROUND_HALF_UP)', () => {
  it('derives subtotal 100.00 and IGV 18.00 from total 118.00', () => {
    expect(valorDeVenta('118.00').toFixed()).toBe('100.00');
    expect(igvDesdeTotal('118.00').toFixed()).toBe('18.00');
    expect(totalDesdeValor('100.00').toFixed()).toBe('118.00');

    expect(
      deriveSaleAmounts({
        amount: '118.00',
        includesIgv: true,
      }),
    ).toEqual({
      subtotal: '100.00',
      discountAmount: '0.00',
      igvRate: DEFAULT_IGV_RATE,
      igvAmount: '18.00',
      otherTaxesAmount: '0.00',
      total: '118.00',
    });
  });

  it('derives total 118.00 and IGV 18.00 when includesIgv is false', () => {
    expect(
      deriveSaleAmounts({
        amount: '100.00',
        includesIgv: false,
      }),
    ).toEqual({
      subtotal: '100.00',
      discountAmount: '0.00',
      igvRate: DEFAULT_IGV_RATE,
      igvAmount: '18.00',
      otherTaxesAmount: '0.00',
      total: '118.00',
    });
  });

  it('guarantees subtotal - discount + igv + otherTaxes === total across difficult rounding cases', () => {
    const amounts = ['0.01', '0.05', '1.00', '9.99', '10.00', '99.99', '100.00', '1234.56'];
    const rates = ['0.1800', '0.1000', '0.0000'];

    for (const rate of rates) {
      for (const amount of amounts) {
        for (const includesIgv of [true, false]) {
          const derived = deriveSaleAmounts({
            amount,
            includesIgv,
            igvRate: rate,
          });
          const recomputed = Money.fromString(derived.subtotal)
            .sub(Money.fromString(derived.discountAmount))
            .add(Money.fromString(derived.igvAmount))
            .add(Money.fromString(derived.otherTaxesAmount));
          expect(recomputed.toFixed()).toBe(derived.total);
        }
      }
    }
  });

  it('converts USD to PEN accurately with 4-decimal exchange rate', () => {
    expect(parseExchangeRate('3.75')).toBe('3.7500');
    expect(convertToPen('100.00', '3.7500').toFixed()).toBe('375.00');
    expect(convertToPen('19.99', '3.7555').toFixed()).toBe('75.07');
  });

  it('rejects negative totals, invalid IGV rates, and zero/negative exchange rates', () => {
    expect(() => valorDeVenta('-10.00')).toThrow();
    expect(() => totalDesdeValor('-1.00')).toThrow();
    expect(() => valorDeVenta('100.00', '1.0000')).toThrow();
    expect(() => valorDeVenta('100.00', '-0.18')).toThrow();
    expect(() => parseExchangeRate('0')).toThrow();
    expect(() => parseExchangeRate('-3.75')).toThrow();
  });
});
