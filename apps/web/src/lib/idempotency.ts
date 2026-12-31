/**
 * Genera claves de idempotencia seguras usando Web Crypto API (`crypto.randomUUID`).
 */
export function createIdempotencyKey(prefix = 'op'): string {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${id}`;
}
