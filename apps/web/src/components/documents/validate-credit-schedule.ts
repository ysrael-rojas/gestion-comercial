import { type InstallmentScheduleItem, Money } from '@gestion-comercial/domain';

export type CreditSchedulePayload =
  | {
      paymentCondition: 'credit';
      creditDueDate: string;
      installmentCount: number;
      installments: Array<{ dueDate: string; amount: string }>;
    }
  | { paymentCondition: 'cash' };

export type CreditScheduleValidationResult =
  | { ok: true; payload: CreditSchedulePayload }
  | { ok: false; error: string };

export function validateCreditSchedule(input: {
  condition: 'cash' | 'credit';
  creditDueDate: string;
  effectiveIssueDate: string;
  installmentRows: InstallmentScheduleItem[];
  expectedTotal: string;
  entityLabel: 'ventas' | 'compras';
}): CreditScheduleValidationResult {
  if (input.condition === 'cash') {
    return { ok: true, payload: { paymentCondition: 'cash' } };
  }

  if (!input.creditDueDate) {
    return {
      ok: false,
      error: `Ingresa la fecha límite de pago para ${input.entityLabel} al crédito.`,
    };
  }
  if (input.effectiveIssueDate && input.creditDueDate < input.effectiveIssueDate) {
    return {
      ok: false,
      error: 'La fecha límite de pago no puede ser anterior a la fecha de emisión.',
    };
  }

  let sum = Money.zero();
  const normalizedRows: Array<{ dueDate: string; amount: string }> = [];

  for (let i = 0; i < input.installmentRows.length; i += 1) {
    const row = input.installmentRows[i];
    if (!row) continue;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate)) {
      return { ok: false, error: `La cuota #${i + 1} no tiene una fecha válida.` };
    }
    if (
      (input.effectiveIssueDate && row.dueDate < input.effectiveIssueDate) ||
      row.dueDate > input.creditDueDate
    ) {
      return {
        ok: false,
        error: `La cuota #${i + 1} debe vencer entre ${input.effectiveIssueDate} y ${input.creditDueDate}.`,
      };
    }

    try {
      const amount = Money.fromString(row.amount.trim());
      if (!amount.isPositive()) {
        return {
          ok: false,
          error: `El monto de la cuota #${i + 1} debe ser mayor a cero.`,
        };
      }
      sum = sum.add(amount);
      normalizedRows.push({ dueDate: row.dueDate, amount: amount.toFixed() });
    } catch {
      return { ok: false, error: `El monto de la cuota #${i + 1} no es válido.` };
    }
  }

  if (normalizedRows.length === 0 || !sum.equals(Money.fromString(input.expectedTotal))) {
    return {
      ok: false,
      error: `La suma de las cuotas debe coincidir exactamente con el total (${input.expectedTotal}).`,
    };
  }

  return {
    ok: true,
    payload: {
      paymentCondition: 'credit',
      creditDueDate: input.creditDueDate,
      installmentCount: normalizedRows.length,
      installments: normalizedRows,
    },
  };
}
