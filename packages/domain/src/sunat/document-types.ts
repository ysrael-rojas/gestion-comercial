import { isValidDni } from '../validators/dni.js';
import { isValidRuc } from '../validators/ruc.js';

export const COUNTERPARTY_DOCUMENT_TYPES = ['1', '4', '6', '7', '0'] as const;

export type CounterpartyDocumentType = (typeof COUNTERPARTY_DOCUMENT_TYPES)[number];

export interface SunatDocumentTypeMetadata {
  code: CounterpartyDocumentType;
  shortName: string;
  maxLength: number;
  numericOnly: boolean;
}

export const SUNAT_DOCUMENT_TYPES: Record<CounterpartyDocumentType, SunatDocumentTypeMetadata> = {
  '1': {
    code: '1',
    shortName: 'DNI',
    maxLength: 8,
    numericOnly: true,
  },
  '4': {
    code: '4',
    shortName: 'Carné de extranjería',
    maxLength: 12,
    numericOnly: false,
  },
  '6': {
    code: '6',
    shortName: 'RUC',
    maxLength: 11,
    numericOnly: true,
  },
  '7': {
    code: '7',
    shortName: 'Pasaporte',
    maxLength: 12,
    numericOnly: false,
  },
  '0': {
    code: '0',
    shortName: 'Otro documento (sin RUC)',
    maxLength: 20,
    numericOnly: false,
  },
};

export function normalizeCounterpartyDocument(
  documentType: CounterpartyDocumentType,
  raw: string,
): string {
  const trimmed = raw.trim();
  if (documentType === '1' || documentType === '6') {
    return trimmed;
  }
  return trimmed.toUpperCase();
}

export function isValidCounterpartyDocument(
  documentType: CounterpartyDocumentType,
  raw: string,
): boolean {
  const normalized = normalizeCounterpartyDocument(documentType, raw);
  switch (documentType) {
    case '6':
      return isValidRuc(normalized);
    case '1':
      return isValidDni(normalized);
    case '4':
      return /^[A-Z0-9]{6,12}$/.test(normalized);
    case '7':
      return /^[A-Z0-9]{5,12}$/.test(normalized);
    case '0':
      return /^[A-Z0-9-]{1,20}$/.test(normalized);
  }
}

export function assertValidCounterpartyDocument(
  documentType: CounterpartyDocumentType,
  raw: string,
): string {
  const normalized = normalizeCounterpartyDocument(documentType, raw);
  if (!isValidCounterpartyDocument(documentType, normalized)) {
    throw new RangeError(`Invalid SUNAT Catálogo 06 document (${documentType}): "${raw}"`);
  }
  return normalized;
}
