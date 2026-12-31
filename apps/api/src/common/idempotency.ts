import { BadRequestException } from '@nestjs/common';

export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

/**
 * Exige el header `Idempotency-Key` no vacío y con longitud acotada.
 * Usado en operaciones financieras obligatoriamente idempotentes (pagos, caja, ajustes).
 */
export function requireIdempotencyKey(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new BadRequestException({
      error: 'Falta clave de idempotencia',
      message: 'Envía el encabezado Idempotency-Key para registrar esta operación de forma segura.',
      errors: [
        { path: 'Idempotency-Key', message: 'El encabezado Idempotency-Key es obligatorio.' },
      ],
    });
  }
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new BadRequestException({
      error: 'Clave de idempotencia inválida',
      message: `La clave Idempotency-Key no puede exceder ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres.`,
      errors: [
        {
          path: 'Idempotency-Key',
          message: `Máximo ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres.`,
        },
      ],
    });
  }
  return trimmed;
}

/**
 * Normaliza un `Idempotency-Key` opcional (retrocompatible para ventas y compras).
 */
export function normalizeOptionalIdempotencyKey(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new BadRequestException({
      error: 'Clave de idempotencia inválida',
      message: `La clave Idempotency-Key no puede exceder ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres.`,
      errors: [
        {
          path: 'Idempotency-Key',
          message: `Máximo ${MAX_IDEMPOTENCY_KEY_LENGTH} caracteres.`,
        },
      ],
    });
  }
  return trimmed;
}
