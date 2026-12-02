export const VOUCHER_TYPES = ['01', '03', '07', '08', '12'] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

export const NUMBERING_MODES = ['auto', 'manual'] as const;
export type NumberingMode = (typeof NUMBERING_MODES)[number];

export const MAX_CORRELATIVO = 99_999_999;

const SERIES_PATTERNS: Record<VoucherType, RegExp> = {
  '01': /^(F[A-Z0-9]{3}|[0-9]{4})$/,
  '03': /^(B[A-Z0-9]{3}|[0-9]{4})$/,
  '07': /^([FB][A-Z0-9]{3}|[0-9]{4})$/,
  '08': /^([FB][A-Z0-9]{3}|[0-9]{4})$/,
  '12': /^[A-Z0-9]{4}$/,
};

export function normalizeSeriesCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidSeriesCodeForType(voucherType: VoucherType, series: string): boolean {
  const normalized = normalizeSeriesCode(series);
  return SERIES_PATTERNS[voucherType].test(normalized);
}

export function assertValidSeriesCodeForType(voucherType: VoucherType, series: string): string {
  const normalized = normalizeSeriesCode(series);
  if (!isValidSeriesCodeForType(voucherType, normalized)) {
    throw new RangeError(`Invalid series code "${series}" for voucher type "${voucherType}"`);
  }
  return normalized;
}

export function nextCorrelativo(lastUsedCorrelativo: number, startingCorrelativo = 1): number {
  if (
    !Number.isInteger(startingCorrelativo) ||
    startingCorrelativo < 1 ||
    startingCorrelativo > MAX_CORRELATIVO
  ) {
    throw new RangeError(
      `startingCorrelativo must be an integer between 1 and ${MAX_CORRELATIVO}: ${startingCorrelativo}`,
    );
  }
  if (!Number.isInteger(lastUsedCorrelativo) || lastUsedCorrelativo < startingCorrelativo - 1) {
    throw new RangeError(
      `lastUsedCorrelativo (${lastUsedCorrelativo}) must be >= startingCorrelativo - 1 (${startingCorrelativo - 1})`,
    );
  }
  if (lastUsedCorrelativo >= MAX_CORRELATIVO) {
    throw new RangeError(`Series reached maximum correlativo ${MAX_CORRELATIVO}`);
  }
  return lastUsedCorrelativo + 1;
}

export function formatCorrelativo(correlativo: number): string {
  if (!Number.isInteger(correlativo) || correlativo < 1 || correlativo > MAX_CORRELATIVO) {
    throw new RangeError(
      `correlativo must be an integer between 1 and ${MAX_CORRELATIVO}: ${correlativo}`,
    );
  }
  return String(correlativo).padStart(8, '0');
}

export function formatVoucherId(series: string, correlativo: number): string {
  const normalized = normalizeSeriesCode(series);
  if (!/^[A-Z0-9]{4}$/.test(normalized)) {
    throw new RangeError(`Invalid series code "${series}"`);
  }
  return `${normalized}-${formatCorrelativo(correlativo)}`;
}

export function parseVoucherId(voucherId: string): { series: string; correlativo: number } {
  const trimmed = voucherId.trim().toUpperCase();
  const match = /^([A-Z0-9]{4})-(\d{1,8})$/.exec(trimmed);
  if (!match || !match[1] || !match[2]) {
    throw new RangeError(`Invalid voucher ID format: "${voucherId}"`);
  }
  const correlativo = Number.parseInt(match[2], 10);
  if (correlativo < 1 || correlativo > MAX_CORRELATIVO) {
    throw new RangeError(`Voucher correlativo out of range: "${voucherId}"`);
  }
  return {
    series: match[1],
    correlativo,
  };
}
