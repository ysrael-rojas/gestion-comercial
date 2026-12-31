/**
 * Detecta violaciones de restricción UNIQUE (`23505`) tanto en el error directo
 * de `pg` como envueltas en `error.cause` por Drizzle ORM.
 */
export function isPgUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  return err.code === '23505' || err.cause?.code === '23505';
}

/**
 * Detecta excepciones de negocio lanzadas por triggers PL/pgSQL (`P0001`).
 */
export function isPgTriggerException(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  return err.code === 'P0001' || err.cause?.code === 'P0001';
}

/**
 * Detecta violaciones de CHECK o trigger de inmutabilidad (`23514`).
 */
export function isPgCheckViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  return err.code === '23514' || err.cause?.code === '23514';
}
