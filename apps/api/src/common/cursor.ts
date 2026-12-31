export interface DecodedTypedCursor {
  sortBy: string;
  sortDir: 'asc' | 'desc';
  value: string;
  id: string;
}

const TYPED_CURSOR_PREFIX = 'v2:';

/**
 * Codifica un cursor ligado al `(sortBy, sortDir)` activo para evitar saltos o
 * duplicados al paginar con ordenamientos no predeterminados.
 */
export function encodeTypedCursor(
  sortBy: string,
  sortDir: 'asc' | 'desc',
  primaryValue: string,
  id: string,
): string {
  const payload = JSON.stringify([sortBy, sortDir, primaryValue, id]);
  return `${TYPED_CURSOR_PREFIX}${Buffer.from(payload, 'utf8').toString('base64url')}`;
}

/**
 * Decodifica un cursor v2 verificando que coincida con el ordenamiento actual.
 * Mantiene compatibilidad con cursores legacy `value|id` usando `lastIndexOf('|')`
 * únicamente cuando se consulta el orden por defecto.
 */
export function decodeTypedCursor(
  raw: string | undefined,
  expectedSortBy: string,
  expectedSortDir: 'asc' | 'desc',
  legacyDefaultMatch?: { sortBy: string; sortDir: 'asc' | 'desc' },
): DecodedTypedCursor | null {
  if (!raw) {
    return null;
  }

  if (raw.startsWith(TYPED_CURSOR_PREFIX)) {
    try {
      const json = Buffer.from(raw.slice(TYPED_CURSOR_PREFIX.length), 'base64url').toString('utf8');
      const parsed = JSON.parse(json) as unknown;
      if (
        Array.isArray(parsed) &&
        parsed.length === 4 &&
        parsed[0] === expectedSortBy &&
        parsed[1] === expectedSortDir &&
        typeof parsed[2] === 'string' &&
        typeof parsed[3] === 'string' &&
        parsed[3].length > 0
      ) {
        return {
          sortBy: expectedSortBy,
          sortDir: expectedSortDir,
          value: parsed[2],
          id: parsed[3],
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  if (
    legacyDefaultMatch &&
    (expectedSortBy !== legacyDefaultMatch.sortBy || expectedSortDir !== legacyDefaultMatch.sortDir)
  ) {
    return null;
  }

  const sep = raw.lastIndexOf('|');
  if (sep <= 0) {
    return null;
  }
  const value = raw.slice(0, sep);
  const id = raw.slice(sep + 1);
  if (!value || !id) {
    return null;
  }
  return {
    sortBy: expectedSortBy,
    sortDir: expectedSortDir,
    value,
    id,
  };
}

/**
 * Compara `(aVal, aId)` contra un cursor `(cursorVal, cursorId)` devolviendo `true`
 * si el elemento aparece estrictamente después en el ordenamiento dado.
 */
export function isAfterCursor(
  cmpPrimary: number,
  aId: string,
  cursorId: string,
  sortDir: 'asc' | 'desc',
): boolean {
  if (sortDir === 'desc') {
    return cmpPrimary < 0 || (cmpPrimary === 0 && aId.localeCompare(cursorId) < 0);
  }
  return cmpPrimary > 0 || (cmpPrimary === 0 && aId.localeCompare(cursorId) > 0);
}
