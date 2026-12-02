import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAYMENT_METHOD_CONFIGS,
  getCompatibleAccountKinds,
  getDefaultPaymentMethodLabel,
  getEffectivePaymentMethodLabel,
  isBankingLawCompliantMethod,
  isCashPaymentMethod,
  isCreditPaymentMethod,
  PAYMENT_METHODS,
  SUNAT_PAYMENT_METHODS,
} from '../src/index.js';

describe('SUNAT Catálogo 59 & digital wallets', () => {
  it('defines metadata and default configs for every supported payment method enum value', () => {
    expect(Object.keys(SUNAT_PAYMENT_METHODS).sort()).toEqual([...PAYMENT_METHODS].sort());
    expect(DEFAULT_PAYMENT_METHOD_CONFIGS.map((c) => c.method).sort()).toEqual(
      [...PAYMENT_METHODS].sort(),
    );
  });

  it('distinguishes cash, banking-law compliant methods, and deferred credit (013)', () => {
    expect(isCashPaymentMethod('008')).toBe(true);
    expect(isCashPaymentMethod('009')).toBe(true);
    expect(isCashPaymentMethod('yape')).toBe(false);

    expect(isBankingLawCompliantMethod('008')).toBe(false);
    expect(isBankingLawCompliantMethod('yape')).toBe(true);
    expect(isBankingLawCompliantMethod('plin')).toBe(true);
    expect(isBankingLawCompliantMethod('003')).toBe(true);
    expect(isBankingLawCompliantMethod('005')).toBe(true);

    expect(isCreditPaymentMethod('013')).toBe(true);
    expect(isCreditPaymentMethod('008')).toBe(false);
  });

  it('resolves display labels respecting label_override without mutating code', () => {
    expect(getDefaultPaymentMethodLabel('008')).toBe('Efectivo');
    expect(getEffectivePaymentMethodLabel('008', null)).toBe('Efectivo');
    expect(getEffectivePaymentMethodLabel('008', '   ')).toBe('Efectivo');
    expect(getEffectivePaymentMethodLabel('008', 'Caja rápida')).toBe('Caja rápida');
    expect(getCompatibleAccountKinds('008')).toEqual(['cash_box']);
    expect(getCompatibleAccountKinds('yape')).toEqual(['wallet', 'bank']);
  });
});
