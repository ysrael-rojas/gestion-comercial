import { describe, expect, it } from 'vitest';
import {
  assertValidCounterpartyDocument,
  COUNTERPARTY_DOCUMENT_TYPES,
  isValidCounterpartyDocument,
  normalizeCounterpartyDocument,
  SUNAT_DOCUMENT_TYPES,
} from '../src/sunat/document-types.js';
import { assertValidDni, isValidDni, normalizeDni } from '../src/validators/dni.js';

describe('DNI validation', () => {
  it('accepts valid 8-digit Peruvian DNI numbers', () => {
    expect(normalizeDni(' 41234567 ')).toBe('41234567');
    expect(isValidDni('41234567')).toBe(true);
    expect(isValidDni('00123456')).toBe(true);
    expect(assertValidDni(' 41234567 ')).toBe('41234567');
  });

  it('rejects malformed DNIs', () => {
    expect(isValidDni('1234567')).toBe(false);
    expect(isValidDni('123456789')).toBe(false);
    expect(isValidDni('4123456A')).toBe(false);
    expect(() => assertValidDni('1234')).toThrow();
  });
});

describe('SUNAT Catálogo 06 counterparty documents', () => {
  it('contains all expected Catálogo 06 codes', () => {
    expect(COUNTERPARTY_DOCUMENT_TYPES).toEqual(['1', '4', '6', '7', '0']);
    expect(SUNAT_DOCUMENT_TYPES['6'].shortName).toBe('RUC');
    expect(SUNAT_DOCUMENT_TYPES['1'].shortName).toBe('DNI');
  });

  it('validates and normalizes each document type correctly', () => {
    expect(isValidCounterpartyDocument('6', ' 20100070970 ')).toBe(true);
    expect(isValidCounterpartyDocument('6', '20100070971')).toBe(false);

    expect(isValidCounterpartyDocument('1', '41234567')).toBe(true);
    expect(isValidCounterpartyDocument('1', '4123456')).toBe(false);

    expect(normalizeCounterpartyDocument('4', ' ce001234 ')).toBe('CE001234');
    expect(isValidCounterpartyDocument('4', 'ce001234')).toBe(true);
    expect(isValidCounterpartyDocument('4', '12345')).toBe(false);

    expect(normalizeCounterpartyDocument('7', ' ab123456 ')).toBe('AB123456');
    expect(isValidCounterpartyDocument('7', 'ab123456')).toBe(true);
    expect(isValidCounterpartyDocument('7', 'A12')).toBe(false);

    expect(normalizeCounterpartyDocument('0', ' nd-001 ')).toBe('ND-001');
    expect(isValidCounterpartyDocument('0', 'ND-001')).toBe(true);
    expect(isValidCounterpartyDocument('0', '')).toBe(false);

    expect(assertValidCounterpartyDocument('7', ' ab123456 ')).toBe('AB123456');
    expect(() => assertValidCounterpartyDocument('6', '20100070979')).toThrow();
  });
});
