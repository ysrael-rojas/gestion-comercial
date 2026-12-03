import type { Currency } from '../account.js';
import { businessDate } from '../business-date.js';
import { Money } from '../money.js';
import { isBankingLawCompliantMethod, type PaymentMethod } from '../sunat/payment-methods.js';

export type LegalThresholdKind = 'banking_law' | 'unidentified_boleta' | 'uit';

export interface LegalThresholdRuleInput {
  kind: LegalThresholdKind;
  amount: string;
  currency: Currency;
  validFrom: string;
  validTo: string | null;
  legalReference?: string | null;
}

/**
 * Umbral vigente de bancarización en Perú (Ley N.° 28194, modif. D.L. N.° 1529 —
 * vigente desde 01/04/2022, verificado 2026-12-02):
 * S/ 2,000.00 o US$ 500.00.
 */
export const DEFAULT_BANKING_LAW_THRESHOLDS: Record<Currency, string> = {
  PEN: '2000.00',
  USD: '500.00',
};

export const DEFAULT_BANKING_LAW_REFERENCE =
  'Ley N.° 28194 / D.L. N.° 1529 — Bancarización desde S/ 2,000 o US$ 500';

export function resolveActiveLegalThreshold(
  thresholds: ReadonlyArray<LegalThresholdRuleInput>,
  kind: LegalThresholdKind,
  currency: Currency,
  onDate: string = businessDate(),
): LegalThresholdRuleInput | null {
  const matching = thresholds
    .filter(
      (item) =>
        item.kind === kind &&
        item.currency === currency &&
        item.validFrom <= onDate &&
        (item.validTo === null || item.validTo >= onDate),
    )
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom));

  return matching[0] ?? null;
}

export interface EvaluateBankingLawInput {
  amount: string;
  currency: Currency;
  method?: PaymentMethod;
  thresholds: ReadonlyArray<LegalThresholdRuleInput>;
  issueDate?: string;
}

export interface EvaluateBankingLawResult {
  requiresBankingMethod: boolean;
  thresholdAmount: string;
  currency: Currency;
  legalReference: string | null;
  isMethodAllowed: boolean;
}

/**
 * Evalúa la obligación de usar medio de pago del sistema financiero (Ley 28194 / D.L. 1529)
 * comparando contra `legal_thresholds` recibidos (sin hardcodear montos en la vista).
 */
export function evaluateBankingLaw(input: EvaluateBankingLawInput): EvaluateBankingLawResult {
  const activeRule = resolveActiveLegalThreshold(
    input.thresholds,
    'banking_law',
    input.currency,
    input.issueDate ?? businessDate(),
  );

  const thresholdMoney = Money.fromString(
    activeRule?.amount ?? DEFAULT_BANKING_LAW_THRESHOLDS[input.currency],
  );
  const amountMoney = Money.fromString(input.amount);
  const requiresBankingMethod = amountMoney.gte(thresholdMoney);

  const isMethodAllowed =
    input.method === undefined
      ? true
      : !requiresBankingMethod || isBankingLawCompliantMethod(input.method);

  return {
    requiresBankingMethod,
    thresholdAmount: thresholdMoney.toFixed(),
    currency: input.currency,
    legalReference: activeRule?.legalReference ?? DEFAULT_BANKING_LAW_REFERENCE,
    isMethodAllowed,
  };
}
