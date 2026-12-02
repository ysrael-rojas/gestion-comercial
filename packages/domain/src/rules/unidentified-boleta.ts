import { businessDate } from '../business-date.js';
import { Money } from '../money.js';
import type { CounterpartyDocumentType } from '../sunat/document-types.js';
import { type LegalThresholdRuleInput, resolveActiveLegalThreshold } from './banking-law.js';

/**
 * Umbral de identificación obligatoria en boletas de venta (R.S. N.° 007-99/SUNAT —
 * verificado 2026-12-02). Bajo este umbral se permite venta sin identificar al comprador.
 */
export const DEFAULT_UNIDENTIFIED_BOLETA_THRESHOLD_PEN = '700.00';

export const DEFAULT_UNIDENTIFIED_BOLETA_REFERENCE =
  'R.S. N.° 007-99/SUNAT — Boleta con DNI o RUC desde S/ 700';

export interface EvaluateUnidentifiedBoletaInput {
  amountPen: string;
  documentType?: CounterpartyDocumentType | null;
  thresholds: ReadonlyArray<LegalThresholdRuleInput>;
  issueDate?: string;
}

export interface EvaluateUnidentifiedBoletaResult {
  requiresCustomerIdentification: boolean;
  thresholdAmount: string;
  legalReference: string | null;
  isAllowed: boolean;
}

/**
 * Determina si la venta puede registrarse con «Cliente sin identificar» (documento tipo '0')
 * o si exige DNI, RUC u otro documento identificado según `legal_thresholds`.
 */
export function evaluateUnidentifiedBoleta(
  input: EvaluateUnidentifiedBoletaInput,
): EvaluateUnidentifiedBoletaResult {
  const activeRule = resolveActiveLegalThreshold(
    input.thresholds,
    'unidentified_boleta',
    'PEN',
    input.issueDate ?? businessDate(),
  );

  const thresholdMoney = Money.fromString(
    activeRule?.amount ?? DEFAULT_UNIDENTIFIED_BOLETA_THRESHOLD_PEN,
  );
  const amountMoney = Money.fromString(input.amountPen);
  const requiresCustomerIdentification = amountMoney.gte(thresholdMoney);

  const hasIdentifiedDoc =
    input.documentType !== undefined && input.documentType !== null && input.documentType !== '0';

  const isAllowed = !requiresCustomerIdentification || hasIdentifiedDoc;

  return {
    requiresCustomerIdentification,
    thresholdAmount: thresholdMoney.toFixed(),
    legalReference: activeRule?.legalReference ?? DEFAULT_UNIDENTIFIED_BOLETA_REFERENCE,
    isAllowed,
  };
}
