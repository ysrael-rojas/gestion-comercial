'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

export interface UrlTableStateOptions<TSort extends string> {
  defaultLimit?: number;
  defaultSortBy: TSort;
  defaultSortDir?: 'asc' | 'desc';
  allowedSortKeys: readonly TSort[];
  allowedLimits?: readonly number[];
}

const DEFAULT_ALLOWED_LIMITS = [10, 25, 50, 100] as const;

export function useUrlTableState<TSort extends string>({
  defaultLimit = 25,
  defaultSortBy,
  defaultSortDir = 'desc',
  allowedSortKeys,
  allowedLimits = DEFAULT_ALLOWED_LIMITS,
}: UrlTableStateOptions<TSort>) {
  const pathname = usePathname();
  const initialSearchParams = useSearchParams();
  const [paramsString, setParamsString] = useState<string>(() => initialSearchParams.toString());

  // Sync with browser Back/Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      setParamsString(window.location.search.replace(/^\?/, ''));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const currentParams = useMemo(() => new URLSearchParams(paramsString), [paramsString]);

  const rawPage = Number(currentParams.get('page') ?? '1');
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const rawLimit = Number(currentParams.get('limit') ?? String(defaultLimit));
  const limit = allowedLimits.includes(rawLimit) ? rawLimit : defaultLimit;

  const rawSortBy = currentParams.get('sortBy');
  const sortBy = (
    rawSortBy && allowedSortKeys.includes(rawSortBy as TSort) ? rawSortBy : defaultSortBy
  ) as TSort;

  const rawSortDir = currentParams.get('sortDir');
  const sortDir: 'asc' | 'desc' =
    rawSortDir === 'asc' || rawSortDir === 'desc' ? rawSortDir : defaultSortDir;

  // Sync URL from state in an effect (never call history.replaceState inside a setState updater)
  useEffect(() => {
    const target = paramsString ? `${pathname}?${paramsString}` : pathname;
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== target) {
      window.history.replaceState(null, '', target);
    }
  }, [pathname, paramsString]);

  const updateParams = useCallback(
    (patch: Record<string, string | number | null | undefined>, resetPage = false) => {
      setParamsString((prev) => {
        const next = new URLSearchParams(prev);

        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined || value === null || value === '') {
            next.delete(key);
          } else {
            next.set(key, String(value));
          }
        }

        if (resetPage) {
          next.delete('page');
        }

        // Clean default values from URL to keep links short and clean
        if (next.get('page') === '1') next.delete('page');
        if (next.get('limit') === String(defaultLimit)) next.delete('limit');
        if (next.get('sortBy') === defaultSortBy) next.delete('sortBy');
        if (next.get('sortDir') === defaultSortDir) next.delete('sortDir');

        return next.toString();
      });
    },
    [defaultLimit, defaultSortBy, defaultSortDir],
  );

  const setPage = useCallback(
    (nextPage: number) => {
      updateParams({ page: nextPage <= 1 ? null : nextPage }, false);
    },
    [updateParams],
  );

  const setLimit = useCallback(
    (nextLimit: number) => {
      updateParams({ limit: nextLimit === defaultLimit ? null : nextLimit }, true);
    },
    [defaultLimit, updateParams],
  );

  const setSort = useCallback(
    (nextSortBy: string, nextSortDir: 'asc' | 'desc') => {
      updateParams(
        {
          sortBy: nextSortBy === defaultSortBy ? null : nextSortBy,
          sortDir: nextSortDir === defaultSortDir ? null : nextSortDir,
        },
        true,
      );
    },
    [defaultSortBy, defaultSortDir, updateParams],
  );

  const getParam = useCallback(
    (key: string): string => currentParams.get(key) ?? '',
    [currentParams],
  );

  const clearAll = useCallback(() => {
    setParamsString('');
  }, []);

  return useMemo(
    () => ({
      page,
      limit,
      sortBy,
      sortDir,
      getParam,
      setPage,
      setLimit,
      setSort,
      updateParams,
      clearAll,
    }),
    [page, limit, sortBy, sortDir, getParam, setPage, setLimit, setSort, updateParams, clearAll],
  );
}
