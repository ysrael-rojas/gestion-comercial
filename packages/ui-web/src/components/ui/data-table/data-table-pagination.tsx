'use client';

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { cn } from '../../../utils';
import { Button } from '../button';
import { type DataTableLabels, DEFAULT_DATA_TABLE_LABELS } from './types';

function buildPageItems(
  currentPage: number,
  totalPages: number,
): Array<number | 'ellipsis-start' | 'ellipsis-end'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }

  const items: Array<number | 'ellipsis-start' | 'ellipsis-end'> = [1];
  const windowStart = Math.max(2, currentPage - 1);
  const windowEnd = Math.min(totalPages - 1, currentPage + 1);

  if (windowStart > 2) {
    items.push('ellipsis-start');
  }
  for (let p = windowStart; p <= windowEnd; p += 1) {
    items.push(p);
  }
  if (windowEnd < totalPages - 1) {
    items.push('ellipsis-end');
  }
  items.push(totalPages);

  return items;
}

interface DataTablePaginationProps {
  tableId: string;
  rangeFrom: number;
  rangeTo: number;
  totalCount: number;
  recordUnit: string;
  currentPage: number;
  totalPages: number;
  pageSize: number;
  pageSizeOptions: number[];
  onPageSelect: (page: number) => void;
  onPageSizeSelect: (size: number) => void;
  labels: DataTableLabels;
}

export function DataTablePagination({
  tableId,
  rangeFrom,
  rangeTo,
  totalCount,
  recordUnit,
  currentPage,
  totalPages,
  pageSize,
  pageSizeOptions,
  onPageSelect,
  onPageSizeSelect,
  labels,
}: DataTablePaginationProps) {
  const pageItems = buildPageItems(currentPage, totalPages);
  const usesDefaultRange = labels.showingRange === DEFAULT_DATA_TABLE_LABELS.showingRange;

  return (
    <div
      data-testid={`data-table-pagination-${tableId}`}
      className="flex flex-col gap-3 border-t border-slate-200/80 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 sm:text-sm">
        <p className="tabular-nums" aria-live="polite">
          {usesDefaultRange ? (
            <>
              Mostrando{' '}
              <span className="font-mono font-semibold text-slate-900">
                {rangeFrom}–{rangeTo}
              </span>{' '}
              de <span className="font-mono font-semibold text-slate-900">{totalCount}</span>{' '}
              {recordUnit}
            </>
          ) : (
            <>
              <span className="font-medium text-slate-800">
                {labels.showingRange(rangeFrom, rangeTo, totalCount)}
              </span>{' '}
              {recordUnit}
            </>
          )}
        </p>

        <div className="flex items-center gap-2">
          <label
            htmlFor={`${tableId}-page-size`}
            className="text-xs font-medium text-slate-600 whitespace-nowrap"
          >
            {labels.rowsPerPage}
          </label>
          <select
            id={`${tableId}-page-size`}
            data-testid={`data-table-pagesize-${tableId}`}
            value={pageSize}
            onChange={(event) => onPageSizeSelect(Number(event.target.value))}
            className="h-10 cursor-pointer rounded-lg border border-slate-300 bg-card px-2 font-mono text-xs font-semibold text-slate-800 tabular-nums transition-colors hover:border-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none sm:h-9"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      </div>

      {totalPages > 1 ? (
        <nav
          aria-label="Paginación"
          className="flex flex-wrap items-center justify-between gap-1.5 sm:justify-end"
        >
          <div className="flex w-full items-center justify-between gap-2 sm:hidden">
            <Button
              type="button"
              variant="outline"
              size="default"
              onClick={() => onPageSelect(currentPage - 1)}
              disabled={currentPage <= 1}
              className="min-h-11 border-slate-300 bg-card text-sm"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>{labels.previousPage}</span>
            </Button>
            <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
              {labels.pageOf(currentPage, totalPages)}
            </span>
            <Button
              type="button"
              variant="outline"
              size="default"
              onClick={() => onPageSelect(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="min-h-11 border-slate-300 bg-card text-sm"
            >
              <span>{labels.nextPage}</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="hidden items-center gap-1 sm:flex">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={labels.firstPage}
              onClick={() => onPageSelect(1)}
              disabled={currentPage <= 1}
              className="h-9 w-9 border-slate-300 bg-card text-slate-700"
            >
              <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={labels.previousPage}
              onClick={() => onPageSelect(currentPage - 1)}
              disabled={currentPage <= 1}
              className="h-9 w-9 border-slate-300 bg-card text-slate-700"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>

            {pageItems.map((item) =>
              typeof item === 'string' ? (
                <span
                  key={item}
                  aria-hidden="true"
                  className="flex h-9 w-7 items-center justify-center text-xs font-semibold text-slate-600 select-none"
                >
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  onClick={() => onPageSelect(item)}
                  aria-current={item === currentPage ? 'page' : undefined}
                  aria-label={`Página ${item}`}
                  className={cn(
                    'inline-flex h-9 min-w-9 cursor-pointer items-center justify-center rounded-lg border px-2 font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                    item === currentPage
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-transparent bg-transparent text-slate-700 hover:border-slate-300 hover:bg-card',
                  )}
                >
                  {item}
                </button>
              ),
            )}

            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={labels.nextPage}
              onClick={() => onPageSelect(currentPage + 1)}
              disabled={currentPage >= totalPages}
              className="h-9 w-9 border-slate-300 bg-card text-slate-700"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              aria-label={labels.lastPage}
              onClick={() => onPageSelect(totalPages)}
              disabled={currentPage >= totalPages}
              className="h-9 w-9 border-slate-300 bg-card text-slate-700"
            >
              <ChevronsRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </nav>
      ) : null}
    </div>
  );
}
