import { describe, expect, it } from 'vitest';
import {
  evaluateBankingLaw,
  evaluateUnidentifiedBoleta,
  type LegalThresholdRuleInput,
} from '../src/index.js';

const ACTIVE_THRESHOLDS: LegalThresholdRuleInput[] = [
  {
    kind: 'banking_law',
    amount: '3500.00',
    currency: 'PEN',
    validFrom: '2018-01-01',
    validTo: '2022-03-31',
    legalReference: 'Ley N.° 28194 — tope anterior S/ 3,500',
  },
  {
    kind: 'banking_law',
    amount: '2000.00',
    currency: 'PEN',
    validFrom: '2022-04-01',
    validTo: null,
    legalReference: 'Ley N.° 28194 / D.L. N.° 1529 — S/ 2,000',
  },
  {
    kind: 'banking_law',
    amount: '500.00',
    currency: 'USD',
    validFrom: '2022-04-01',
    validTo: null,
    legalReference: 'Ley N.° 28194 / D.L. N.° 1529 — US$ 500',
  },
  {
    kind: 'unidentified_boleta',
    amount: '700.00',
    currency: 'PEN',
    validFrom: '2018-01-01',
    validTo: null,
    legalReference: 'R.S. N.° 007-99/SUNAT — Boleta con DNI desde S/ 700',
  },
];

describe('Banking law (Ley 28194 / D.L. 1529) & Unidentified Boleta rules', () => {
  it('allows cash below S/ 2,000.00 and blocks cash at or above S/ 2,000.00', () => {
    const below = evaluateBankingLaw({
      amount: '1999.99',
      currency: 'PEN',
      method: '008',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(below.requiresBankingMethod).toBe(false);
    expect(below.isMethodAllowed).toBe(true);
    expect(below.thresholdAmount).toBe('2000.00');

    const atThreshold = evaluateBankingLaw({
      amount: '2000.00',
      currency: 'PEN',
      method: '008',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(atThreshold.requiresBankingMethod).toBe(true);
    expect(atThreshold.isMethodAllowed).toBe(false);

    const aboveWithYape = evaluateBankingLaw({
      amount: '2500.00',
      currency: 'PEN',
      method: 'yape',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(aboveWithYape.requiresBankingMethod).toBe(true);
    expect(aboveWithYape.isMethodAllowed).toBe(true);
  });

  it('respects historical banking law thresholds by issueDate and USD thresholds', () => {
    const historical = evaluateBankingLaw({
      amount: '2500.00',
      currency: 'PEN',
      method: '008',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2021-06-15',
    });
    expect(historical.thresholdAmount).toBe('3500.00');
    expect(historical.requiresBankingMethod).toBe(false);
    expect(historical.isMethodAllowed).toBe(true);

    const usdAtLimit = evaluateBankingLaw({
      amount: '500.00',
      currency: 'USD',
      method: '008',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(usdAtLimit.thresholdAmount).toBe('500.00');
    expect(usdAtLimit.requiresBankingMethod).toBe(true);
    expect(usdAtLimit.isMethodAllowed).toBe(false);
  });

  it('allows unidentified boleta strictly below threshold and requires ID from threshold upwards', () => {
    const under = evaluateUnidentifiedBoleta({
      amountPen: '699.99',
      documentType: '0',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(under.requiresCustomerIdentification).toBe(false);
    expect(under.isAllowed).toBe(true);

    const atLimitUnidentified = evaluateUnidentifiedBoleta({
      amountPen: '700.00',
      documentType: '0',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(atLimitUnidentified.requiresCustomerIdentification).toBe(true);
    expect(atLimitUnidentified.isAllowed).toBe(false);

    const atLimitDni = evaluateUnidentifiedBoleta({
      amountPen: '700.00',
      documentType: '1',
      thresholds: ACTIVE_THRESHOLDS,
      issueDate: '2026-12-02',
    });
    expect(atLimitDni.requiresCustomerIdentification).toBe(true);
    expect(atLimitDni.isAllowed).toBe(true);
  });
});
