import { UI_COPY } from '@gestion-comercial/copy';
import {
  type CounterpartyDocumentType,
  isValidCounterpartyDocument,
  normalizeCounterpartyDocument,
} from '@gestion-comercial/domain';

export interface DocumentFeedback {
  state: 'empty' | 'valid' | 'invalid';
  message?: string;
}

export function getLiveDocumentFeedback(
  documentType: CounterpartyDocumentType,
  rawNumber: string,
): DocumentFeedback {
  const normalized = normalizeCounterpartyDocument(documentType, rawNumber);
  if (normalized.length === 0) {
    return { state: 'empty' };
  }

  if (isValidCounterpartyDocument(documentType, normalized)) {
    switch (documentType) {
      case '6':
        return { state: 'valid', message: UI_COPY.documentValidation.rucValid };
      case '1':
        return { state: 'valid', message: UI_COPY.documentValidation.dniValid };
      default:
        return { state: 'valid', message: UI_COPY.documentValidation.genericValid };
    }
  }

  switch (documentType) {
    case '6':
      return { state: 'invalid', message: UI_COPY.documentValidation.rucInvalid };
    case '1':
      return { state: 'invalid', message: UI_COPY.documentValidation.dniInvalid };
    case '4':
      return { state: 'invalid', message: UI_COPY.documentValidation.ceInvalid };
    case '7':
      return { state: 'invalid', message: UI_COPY.documentValidation.passportInvalid };
    case '0':
      return { state: 'invalid', message: UI_COPY.documentValidation.otherInvalid };
  }
}

export function getDocumentPlaceholder(documentType: CounterpartyDocumentType): string {
  switch (documentType) {
    case '6':
      return UI_COPY.directoryShared.documentNumberPlaceholderRuc;
    case '1':
      return UI_COPY.directoryShared.documentNumberPlaceholderDni;
    default:
      return UI_COPY.directoryShared.documentNumberPlaceholderOther;
  }
}
