'use client';

import { useEffect, useState } from 'react';

/**
 * Retrasa la propagación de un valor de búsqueda para evitar llamadas excesivas al API.
 * Si el valor se vacía (`''`), se actualiza de inmediato para que «Limpiar filtros» responda al instante.
 */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    if (value === '' || value === null || value === undefined) {
      setDebounced(value);
      return;
    }

    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [value, delayMs]);

  return debounced;
}
