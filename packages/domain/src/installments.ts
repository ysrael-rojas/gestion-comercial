import { Decimal } from 'decimal.js';
import { Money } from './money.js';

export const MIN_INSTALLMENT_COUNT = 1;
export const MAX_INSTALLMENT_COUNT = 60;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface InstallmentScheduleItem {
  installmentNumber: number;
  dueDate: string;
  amount: string;
}

export interface BuildInstallmentScheduleInput {
  total: Money | string;
  count: number;
  firstDueDate: string;
  intervalDays?: number;
}

export interface BuildInstallmentScheduleByDueDateInput {
  total: Money | string;
  count: number;
  issueDate: string;
  finalDueDate: string;
}

function parseMoney(value: Money | string): Money {
  return typeof value === 'string' ? Money.fromString(value) : value;
}

function parseUtcIsoDateMs(isoDate: string): number {
  if (!ISO_DATE_REGEX.test(isoDate)) {
    throw new RangeError(`Fecha inválida (se esperaba YYYY-MM-DD): "${isoDate}"`);
  }
  const [yearPart, monthPart, dayPart] = isoDate.split('-').map((segment) => Number(segment));
  return Date.UTC(yearPart ?? 2026, (monthPart ?? 1) - 1, dayPart ?? 1);
}

function diffUtcDays(startIso: string, endIso: string): number {
  const startMs = parseUtcIsoDateMs(startIso);
  const endMs = parseUtcIsoDateMs(endIso);
  return Math.round((endMs - startMs) / 86_400_000);
}

function addDaysUtcIso(isoDate: string, days: number): string {
  if (!ISO_DATE_REGEX.test(isoDate)) {
    throw new RangeError(`Fecha inválida (se esperaba YYYY-MM-DD): "${isoDate}"`);
  }
  const [yearPart, monthPart, dayPart] = isoDate.split('-').map((segment) => Number(segment));
  const date = new Date(Date.UTC(yearPart ?? 2026, (monthPart ?? 1) - 1, (dayPart ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

/**
 * Divide un monto positivo en `count` cuotas exactas en céntimos.
 * El residuo de redondeo se asigna íntegramente a la última cuota para que la suma
 * coincida al céntimo con `total` y ninguna cuota sea <= 0.00.
 */
export function splitIntoInstallments(total: Money | string, count: number): string[] {
  if (!Number.isInteger(count) || count < MIN_INSTALLMENT_COUNT || count > MAX_INSTALLMENT_COUNT) {
    throw new RangeError(
      `La cantidad de cuotas debe estar entre ${MIN_INSTALLMENT_COUNT} y ${MAX_INSTALLMENT_COUNT}.`,
    );
  }

  const totalMoney = parseMoney(total);
  if (!totalMoney.isPositive()) {
    throw new RangeError('El monto total a repartir en cuotas debe ser mayor a cero.');
  }

  const totalDec = totalMoney.toDecimal();
  const totalCents = totalDec.mul(100);
  if (totalCents.lt(count)) {
    throw new RangeError(
      `El monto (${totalMoney.toFixed()}) es muy pequeño para repartirse en ${count} cuotas de al menos 0.01.`,
    );
  }

  const baseInstallment = totalDec.div(count).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const parts: string[] = [];
  let accumulated = Money.zero();

  for (let i = 0; i < count - 1; i += 1) {
    const partMoney = Money.fromString(baseInstallment.toFixed(2));
    parts.push(partMoney.toFixed());
    accumulated = accumulated.add(partMoney);
  }

  const remainder = totalMoney.sub(accumulated);
  parts.push(remainder.toFixed());

  return parts;
}

/**
 * Genera el cronograma de cuotas con fechas de vencimiento consecutivas e importes exactos.
 */
export function buildInstallmentSchedule(
  input: BuildInstallmentScheduleInput,
): InstallmentScheduleItem[] {
  const intervalDays = input.intervalDays ?? 15;
  if (!Number.isInteger(intervalDays) || intervalDays < 0 || intervalDays > 365) {
    throw new RangeError('El intervalo en días entre cuotas debe estar entre 0 y 365.');
  }

  const amounts = splitIntoInstallments(input.total, input.count);
  return amounts.map((amount, idx) => ({
    installmentNumber: idx + 1,
    dueDate: addDaysUtcIso(input.firstDueDate, idx * intervalDays),
    amount,
  }));
}

/**
 * Distribuye `count` cuotas entre `issueDate` y `finalDueDate` con montos exactos en céntimos.
 * La última cuota coincide siempre con `finalDueDate`.
 */
export function buildInstallmentScheduleByDueDate(
  input: BuildInstallmentScheduleByDueDateInput,
): InstallmentScheduleItem[] {
  const totalDays = diffUtcDays(input.issueDate, input.finalDueDate);
  if (totalDays < 0) {
    throw new RangeError('La fecha límite de pago no puede ser anterior a la fecha de emisión.');
  }

  const amounts = splitIntoInstallments(input.total, input.count);
  if (amounts.length === 1) {
    return [
      {
        installmentNumber: 1,
        dueDate: input.finalDueDate,
        amount: amounts[0] ?? '0.00',
      },
    ];
  }

  return amounts.map((amount, idx) => {
    const offset =
      idx === amounts.length - 1 ? totalDays : Math.round(((idx + 1) * totalDays) / amounts.length);
    return {
      installmentNumber: idx + 1,
      dueDate: addDaysUtcIso(input.issueDate, offset),
      amount,
    };
  });
}

/**
 * Verifica que las cuotas sean positivas, con fecha válida y cuya suma coincida al céntimo con `total`.
 */
export function assertInstallmentsSumEqualsTotal(
  total: Money | string,
  installments: ReadonlyArray<{ dueDate: string; amount: string }>,
): void {
  if (installments.length < MIN_INSTALLMENT_COUNT || installments.length > MAX_INSTALLMENT_COUNT) {
    throw new RangeError(
      `Debe indicar entre ${MIN_INSTALLMENT_COUNT} y ${MAX_INSTALLMENT_COUNT} cuotas.`,
    );
  }

  const expectedTotal = parseMoney(total);
  let sum = Money.zero();

  for (let i = 0; i < installments.length; i += 1) {
    const item = installments[i];
    if (!item || !ISO_DATE_REGEX.test(item.dueDate)) {
      throw new RangeError(`La cuota #${i + 1} tiene una fecha de vencimiento inválida.`);
    }
    const itemMoney = Money.fromString(item.amount);
    if (!itemMoney.isPositive()) {
      throw new RangeError(`El monto de la cuota #${i + 1} debe ser mayor a cero.`);
    }
    sum = sum.add(itemMoney);
  }

  if (!sum.equals(expectedTotal)) {
    throw new RangeError(
      `La suma de las cuotas (${sum.toFixed()}) no coincide con el total (${expectedTotal.toFixed()}).`,
    );
  }
}
