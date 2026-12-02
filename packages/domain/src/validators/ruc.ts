const RUC_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2] as const;
const VALID_RUC_PREFIXES = new Set(['10', '15', '16', '17', '20']);

export function normalizeRuc(raw: string): string {
  return raw.trim();
}

export function computeRucCheckDigit(firstTenDigits: string): number {
  if (!/^\d{10}$/.test(firstTenDigits)) {
    throw new RangeError(`Invalid RUC base digits: "${firstTenDigits}"`);
  }

  let sum = 0;
  for (let i = 0; i < RUC_WEIGHTS.length; i += 1) {
    const digit = Number.parseInt(firstTenDigits.charAt(i), 10);
    const weight = RUC_WEIGHTS[i] ?? 0;
    sum += digit * weight;
  }

  const remainder = 11 - (sum % 11);
  if (remainder === 10) return 0;
  if (remainder === 11) return 1;
  return remainder;
}

export function isValidRuc(raw: string): boolean {
  const ruc = normalizeRuc(raw);
  if (!/^\d{11}$/.test(ruc)) {
    return false;
  }
  const prefix = ruc.slice(0, 2);
  if (!VALID_RUC_PREFIXES.has(prefix)) {
    return false;
  }

  const expectedCheckDigit = computeRucCheckDigit(ruc.slice(0, 10));
  const lastDigit = Number.parseInt(ruc.charAt(10), 10);

  return expectedCheckDigit === lastDigit;
}

export function assertValidRuc(raw: string): string {
  const ruc = normalizeRuc(raw);
  if (!isValidRuc(ruc)) {
    throw new RangeError(`Invalid SUNAT RUC: "${raw}"`);
  }
  return ruc;
}
