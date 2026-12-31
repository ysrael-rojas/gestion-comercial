import {
  convertToPenStrict,
  getEffectivePaymentMethodLabel,
  type Money,
  PAYMENT_METHODS,
  type PaymentMethod,
} from '@gestion-comercial/domain';

const PAYMENT_METHOD_SET = new Set<string>(PAYMENT_METHODS);

export function toPenAmount(amount: Money, currency: string, exchangeRate: string | null): Money {
  return convertToPenStrict(amount, currency, exchangeRate);
}

export function getEffectiveMethodLabel(
  method: string,
  overrideMap: Map<string, string | null>,
): string {
  const override = overrideMap.get(method) ?? null;
  if (PAYMENT_METHOD_SET.has(method)) {
    return getEffectivePaymentMethodLabel(method as PaymentMethod, override);
  }
  const trimmed = override?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'Otro medio';
}
