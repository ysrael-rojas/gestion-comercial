export function normalizeDni(raw: string): string {
  return raw.trim();
}

export function isValidDni(raw: string): boolean {
  const dni = normalizeDni(raw);
  return /^\d{8}$/.test(dni);
}

export function assertValidDni(raw: string): string {
  const dni = normalizeDni(raw);
  if (!isValidDni(dni)) {
    throw new RangeError(`Invalid Peruvian DNI: "${raw}"`);
  }
  return dni;
}
