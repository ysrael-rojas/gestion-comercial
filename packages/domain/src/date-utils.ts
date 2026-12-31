import type { Money } from './money.js';
import type { VoucherType } from './sunat/voucher-types.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

export interface IsoDateParts {
  year: number;
  month: number;
  day: number;
}

/**
 * Parsea una fecha calendario `YYYY-MM-DD` validando que exista realmente
 * (rechaza valores como `2026-02-31` o `2026-04-31`).
 */
export function parseIsoDateParts(isoDate: string): IsoDateParts {
  if (!ISO_DATE_REGEX.test(isoDate)) {
    throw new RangeError(`Fecha inválida (se esperaba YYYY-MM-DD): "${isoDate}"`);
  }
  const [yearRaw, monthRaw, dayRaw] = isoDate.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Fecha de calendario inexistente: "${isoDate}"`);
  }
  return { year, month, day };
}

/**
 * Convierte una fecha `YYYY-MM-DD` válida a timestamp UTC de medianoche.
 */
export function parseValidIsoDateUtc(isoDate: string): number {
  const { year, month, day } = parseIsoDateParts(isoDate);
  return Date.UTC(year, month - 1, day);
}

/**
 * Suma o resta días calendario sobre una fecha `YYYY-MM-DD` válida.
 */
export function addDaysIsoDate(isoDate: string, days: number): string {
  if (!Number.isInteger(days)) {
    throw new RangeError(`El desplazamiento en días debe ser entero: ${days}`);
  }
  const baseMs = parseValidIsoDateUtc(isoDate);
  return new Date(baseMs + days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * Inicio del día operativo en zona horaria `America/Lima` (UTC-5, sin DST).
 */
export function limaDayStartUtc(isoDate: string): Date {
  parseIsoDateParts(isoDate);
  return new Date(`${isoDate}T00:00:00.000-05:00`);
}

/**
 * Fin del día operativo en zona horaria `America/Lima` (UTC-5, sin DST).
 */
export function limaDayEndUtc(isoDate: string): Date {
  parseIsoDateParts(isoDate);
  return new Date(`${isoDate}T23:59:59.999-05:00`);
}

/**
 * Formatea una fecha ISO `YYYY-MM-DD` para mensajes humanos (`DD/MM/YYYY`).
 */
export function formatDisplayDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) {
    return isoDate;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

/**
 * Signo contable del comprobante según catálogo 01 SUNAT (`07` Nota de Crédito resta).
 */
export function documentSign(voucherType: VoucherType | string): 1 | -1 {
  return voucherType === '07' ? -1 : 1;
}

/**
 * Aplica signo de comprobante (`1` o `-1`) sobre una instancia `Money`.
 */
export function signedMoney(amount: Money, sign: 1 | -1): Money {
  return sign < 0 ? amount.negate() : amount;
}
