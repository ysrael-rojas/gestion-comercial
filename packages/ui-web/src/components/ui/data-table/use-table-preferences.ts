'use client';

import type { VisibilityState } from '@tanstack/react-table';
import * as React from 'react';
import type { DataTableDensity } from './types';

const DENSITY_STORAGE_KEY = 'gc.table.density';
const DESKTOP_MEDIA_QUERY = '(min-width: 768px)';

function readStoredDensity(fallback: DataTableDensity): DataTableDensity {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    if (raw === 'compact' || raw === 'normal') return raw;
  } catch {
    // Ignore storage access errors
  }
  return fallback;
}

function readStoredColumnVisibility(tableId: string): VisibilityState {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`gc.table.cols.${tableId}`);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const result: VisibilityState = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'boolean') {
          result[key] = value;
        }
      }
      return result;
    }
  } catch {
    // Ignore storage access errors
  }
  return {};
}

function subscribeDesktopMedia(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}

function getDesktopSnapshot(): boolean {
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getDesktopServerSnapshot(): null {
  return null;
}

export function useIsDesktop(): boolean | null {
  return React.useSyncExternalStore(
    subscribeDesktopMedia,
    getDesktopSnapshot,
    getDesktopServerSnapshot,
  );
}

export function useTablePreferences(params: {
  tableId: string;
  defaultDensity: DataTableDensity;
  enableDensityToggle: boolean;
  enableColumnVisibility: boolean;
}) {
  const { tableId, defaultDensity, enableDensityToggle, enableColumnVisibility } = params;
  const [density, setDensity] = React.useState<DataTableDensity>(defaultDensity);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});

  React.useEffect(() => {
    if (enableDensityToggle) {
      setDensity(readStoredDensity(defaultDensity));
    }
  }, [defaultDensity, enableDensityToggle]);

  React.useEffect(() => {
    if (enableColumnVisibility) {
      setColumnVisibility(readStoredColumnVisibility(tableId));
    }
  }, [enableColumnVisibility, tableId]);

  const handleDensityChange = React.useCallback((next: DataTableDensity) => {
    setDensity(next);
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const handleColumnVisibilityChange = React.useCallback(
    (updater: VisibilityState | ((prev: VisibilityState) => VisibilityState)) => {
      setColumnVisibility((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        try {
          window.localStorage.setItem(`gc.table.cols.${tableId}`, JSON.stringify(next));
        } catch {
          // Ignore storage access errors
        }
        return next;
      });
    },
    [tableId],
  );

  return {
    density,
    columnVisibility,
    handleDensityChange,
    handleColumnVisibilityChange,
  };
}
