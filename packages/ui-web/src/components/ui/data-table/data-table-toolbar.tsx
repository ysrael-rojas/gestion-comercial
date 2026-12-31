'use client';

import type { Column, VisibilityState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, Check, Columns3, RotateCcw, Rows3, Rows4 } from 'lucide-react';
import { Popover as PopoverPrimitive } from 'radix-ui';
import type * as React from 'react';
import { cn } from '../../../utils';
import { Button } from '../button';
import {
  type DataTableDensity,
  type DataTableLabels,
  type DataTableSortOption,
  readColumnMeta,
} from './types';

interface DataTableToolbarProps<TData> {
  tableId: string;
  toolbarLeft?: React.ReactNode;
  hasActiveFilters: boolean;
  onResetFilters?: () => void;
  showUpdatingBar: boolean;
  shouldRenderMobile: boolean;
  sortOptions: DataTableSortOption[];
  activeMobileSortKey: string;
  activeMobileSortDir: 'asc' | 'desc';
  onMobileSortKeyChange: (key: string) => void;
  onMobileSortDirToggle: () => void;
  enableDensityToggle: boolean;
  density: DataTableDensity;
  onDensityChange: (next: DataTableDensity) => void;
  enableColumnVisibility: boolean;
  hideableColumns: Column<TData, unknown>[];
  hasHiddenColumns: boolean;
  onColumnVisibilityChange: (
    updater: VisibilityState | ((prev: VisibilityState) => VisibilityState),
  ) => void;
  labels: DataTableLabels;
}

export function DataTableToolbar<TData>({
  tableId,
  toolbarLeft,
  hasActiveFilters,
  onResetFilters,
  showUpdatingBar,
  shouldRenderMobile,
  sortOptions,
  activeMobileSortKey,
  activeMobileSortDir,
  onMobileSortKeyChange,
  onMobileSortDirToggle,
  enableDensityToggle,
  density,
  onDensityChange,
  enableColumnVisibility,
  hideableColumns,
  hasHiddenColumns,
  onColumnVisibilityChange,
  labels,
}: DataTableToolbarProps<TData>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {toolbarLeft}
        {hasActiveFilters && onResetFilters ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onResetFilters}
            className="min-h-11 text-slate-700 hover:bg-slate-200/70 hover:text-slate-900 sm:min-h-9"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{labels.clearFilters}</span>
          </Button>
        ) : null}
        {showUpdatingBar ? (
          <span className="text-xs font-medium text-primary" aria-live="polite">
            {labels.updating}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {shouldRenderMobile && sortOptions.length > 0 ? (
          <div className="flex items-center gap-1.5">
            <label htmlFor={`${tableId}-mobile-sort`} className="sr-only">
              {labels.sortByMobile}
            </label>
            <select
              id={`${tableId}-mobile-sort`}
              value={activeMobileSortKey}
              onChange={(event) => {
                if (event.target.value) {
                  onMobileSortKeyChange(event.target.value);
                }
              }}
              className="h-11 rounded-lg border border-slate-300 bg-card px-2.5 text-xs font-medium text-slate-700 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
            >
              {sortOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={activeMobileSortDir === 'asc' ? 'Orden descendente' : 'Orden ascendente'}
              onClick={onMobileSortDirToggle}
              className="size-11 border-slate-300"
            >
              {activeMobileSortDir === 'asc' ? (
                <ArrowUp className="h-4 w-4 text-primary" aria-hidden="true" />
              ) : (
                <ArrowDown className="h-4 w-4 text-primary" aria-hidden="true" />
              )}
            </Button>
          </div>
        ) : null}

        {enableDensityToggle && !shouldRenderMobile ? (
          <fieldset
            aria-label={labels.densityLabel}
            data-testid={`data-table-density-${tableId}`}
            className="inline-flex items-center rounded-lg border border-slate-300/90 bg-card p-0.5 shadow-2xs"
          >
            <button
              type="button"
              onClick={() => onDensityChange('normal')}
              aria-pressed={density === 'normal'}
              title={labels.densityNormal}
              className={cn(
                'inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                density === 'normal'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
              )}
            >
              <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{labels.densityNormal}</span>
            </button>
            <button
              type="button"
              onClick={() => onDensityChange('compact')}
              aria-pressed={density === 'compact'}
              title={labels.densityCompact}
              className={cn(
                'inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                density === 'compact'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
              )}
            >
              <Rows4 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{labels.densityCompact}</span>
            </button>
          </fieldset>
        ) : null}

        {enableColumnVisibility && hideableColumns.length > 0 && !shouldRenderMobile ? (
          <PopoverPrimitive.Root>
            <PopoverPrimitive.Trigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid={`data-table-columns-${tableId}`}
                className={cn(
                  'min-h-9 border-slate-300/90 bg-card px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900',
                  hasHiddenColumns && 'border-primary/50 text-primary',
                )}
              >
                <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{labels.columnsButton}</span>
                {hasHiddenColumns ? (
                  <span className="rounded-full bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary tabular-nums">
                    {hideableColumns.filter((c) => c.getIsVisible()).length}/
                    {hideableColumns.length}
                  </span>
                ) : null}
              </Button>
            </PopoverPrimitive.Trigger>
            <PopoverPrimitive.Portal>
              <PopoverPrimitive.Content
                align="end"
                sideOffset={6}
                className="z-50 w-56 rounded-xl border border-slate-200 bg-popover p-2 text-popover-foreground shadow-lg outline-none"
              >
                <div className="flex items-center justify-between border-b border-slate-100 px-2 pt-1 pb-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {labels.columnsTitle}
                  </span>
                  {hasHiddenColumns ? (
                    <button
                      type="button"
                      onClick={() => onColumnVisibilityChange({})}
                      className="cursor-pointer text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {labels.columnsReset}
                    </button>
                  ) : null}
                </div>
                <div
                  role="menu"
                  aria-label={labels.columnsTitle}
                  className="mt-1.5 max-h-64 space-y-0.5 overflow-y-auto"
                >
                  {hideableColumns.map((col) => {
                    const meta = readColumnMeta(col.columnDef);
                    const headerLabel =
                      meta.label ??
                      (typeof col.columnDef.header === 'string' ? col.columnDef.header : col.id);
                    const visible = col.getIsVisible();
                    return (
                      <button
                        key={col.id}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={visible}
                        onClick={() => col.toggleVisibility(!visible)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="truncate">{headerLabel}</span>
                        <span
                          className={cn(
                            'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors',
                            visible
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-slate-300 bg-white',
                          )}
                        >
                          {visible ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </PopoverPrimitive.Content>
            </PopoverPrimitive.Portal>
          </PopoverPrimitive.Root>
        ) : null}
      </div>
    </div>
  );
}
