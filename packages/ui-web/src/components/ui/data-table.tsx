'use client';

import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type PaginationState,
  type Row,
  type SortingState,
  useReactTable,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCcw } from 'lucide-react';
import * as React from 'react';
import { cn } from '../../utils';
import { Button } from './button';
import { DataTablePagination } from './data-table/data-table-pagination';
import { DataTableSkeleton } from './data-table/data-table-skeleton';
import { DataTableToolbar } from './data-table/data-table-toolbar';
import {
  type DataTableColumnMeta,
  type DataTableDensity,
  type DataTableLabels,
  type DataTableProps,
  type DataTableSortOption,
  DEFAULT_DATA_TABLE_LABELS,
  readColumnMeta,
} from './data-table/types';
import { useIsDesktop, useTablePreferences } from './data-table/use-table-preferences';

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export function DataTable<TData>({
  tableId,
  columns,
  data,
  getRowId,
  getRowTestId,
  getRowClassName,
  manualPagination = false,
  page,
  pageSize,
  defaultPageSize = 25,
  totalCount,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  onPageChange,
  onPageSizeChange,
  manualSorting = false,
  sortBy,
  sortDir,
  onSortChange,
  isLoading = false,
  isFetching = false,
  errorMessage = null,
  onRetry,
  skeletonRowCount = 6,
  showToolbar = true,
  toolbarLeft,
  hasActiveFilters = false,
  onResetFilters,
  enableDensityToggle = true,
  enableColumnVisibility = true,
  defaultDensity = 'normal',
  emptyIcon,
  emptyTitle,
  emptyDescription,
  emptyAction,
  renderMobileCard,
  renderSubRow,
  maxBodyHeightClassName,
  className,
  labels: customLabels,
  hidePaginationWhenSinglePage = false,
  testId,
}: DataTableProps<TData>) {
  const labels = React.useMemo(
    () => ({ ...DEFAULT_DATA_TABLE_LABELS, ...customLabels }),
    [customLabels],
  );

  const isDesktop = useIsDesktop();
  const { density, columnVisibility, handleDensityChange, handleColumnVisibilityChange } =
    useTablePreferences({
      tableId,
      defaultDensity,
      enableDensityToggle,
      enableColumnVisibility,
    });

  const [localSorting, setLocalSorting] = React.useState<SortingState>([]);
  const [localPagination, setLocalPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: pageSize ?? defaultPageSize,
  });

  const effectivePageSize = manualPagination
    ? (pageSize ?? defaultPageSize)
    : localPagination.pageSize;
  const effectivePage = manualPagination ? Math.max(1, page ?? 1) : localPagination.pageIndex + 1;
  const resolvedTotalCount = manualPagination ? (totalCount ?? data.length) : data.length;
  const totalPages = Math.max(1, Math.ceil(resolvedTotalCount / Math.max(1, effectivePageSize)));
  const clampedPage = Math.min(effectivePage, totalPages);

  const effectiveSorting = React.useMemo<SortingState>(() => {
    if (manualSorting) {
      if (!sortBy) return [];
      const matchingCol = columns.find((col) => {
        const meta = readColumnMeta(col);
        const colId =
          'id' in col && col.id ? col.id : 'accessorKey' in col ? String(col.accessorKey) : '';
        return meta.sortKey === sortBy || colId === sortBy;
      });
      const resolvedId = matchingCol
        ? 'id' in matchingCol && matchingCol.id
          ? matchingCol.id
          : 'accessorKey' in matchingCol
            ? String(matchingCol.accessorKey)
            : sortBy
        : sortBy;
      return [{ id: resolvedId, desc: sortDir === 'desc' }];
    }
    return localSorting;
  }, [columns, manualSorting, sortBy, sortDir, localSorting]);

  const handleSortingChange = React.useCallback(
    (updater: SortingState | ((prev: SortingState) => SortingState)) => {
      const next = typeof updater === 'function' ? updater(effectiveSorting) : updater;
      if (manualSorting) {
        const first = next[0];
        if (!first) {
          if (sortBy && onSortChange) {
            onSortChange(sortBy, sortDir === 'asc' ? 'desc' : 'asc');
          }
          return;
        }
        const matchingCol = columns.find((col) => {
          const colId =
            'id' in col && col.id ? col.id : 'accessorKey' in col ? String(col.accessorKey) : '';
          return colId === first.id;
        });
        const meta = readColumnMeta(matchingCol);
        onSortChange?.(meta.sortKey ?? first.id, first.desc ? 'desc' : 'asc');
      } else {
        setLocalSorting(next);
        setLocalPagination((prev) => ({ ...prev, pageIndex: 0 }));
      }
    },
    [columns, effectiveSorting, manualSorting, onSortChange, sortBy, sortDir],
  );

  const normalizedColumns = React.useMemo<ColumnDef<TData, unknown>[]>(() => {
    return columns.map((col) => {
      const meta = readColumnMeta(col);
      if (meta.hideable === false && col.enableHiding === undefined) {
        return { ...col, enableHiding: false };
      }
      return col;
    });
  }, [columns]);

  const table = useReactTable({
    data,
    columns: normalizedColumns,
    getRowId,
    state: {
      sorting: effectiveSorting,
      columnVisibility,
      pagination: manualPagination
        ? { pageIndex: clampedPage - 1, pageSize: effectivePageSize }
        : localPagination,
    },
    manualPagination,
    manualSorting,
    pageCount: manualPagination ? totalPages : undefined,
    enableSortingRemoval: !manualSorting,
    onSortingChange: handleSortingChange,
    onColumnVisibilityChange: handleColumnVisibilityChange,
    onPaginationChange: manualPagination
      ? (updater) => {
          const current: PaginationState = {
            pageIndex: clampedPage - 1,
            pageSize: effectivePageSize,
          };
          const next = typeof updater === 'function' ? updater(current) : updater;
          if (next.pageSize !== effectivePageSize) {
            onPageSizeChange?.(next.pageSize);
          } else if (next.pageIndex !== current.pageIndex) {
            onPageChange?.(next.pageIndex + 1);
          }
        }
      : setLocalPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: manualSorting ? undefined : getSortedRowModel(),
    getPaginationRowModel: manualPagination ? undefined : getPaginationRowModel(),
  });

  const allColumns = table.getAllLeafColumns();
  const hideableColumns = allColumns.filter((col) => col.getCanHide());
  const visibleColumnCount = table.getVisibleLeafColumns().length || 1;
  const rows = table.getRowModel().rows;

  const sortOptions = React.useMemo<DataTableSortOption[]>(() => {
    return allColumns
      .filter((col) => col.getCanSort())
      .map((col) => {
        const meta = readColumnMeta(col.columnDef);
        const headerText = typeof col.columnDef.header === 'string' ? col.columnDef.header : col.id;
        return {
          key: manualSorting ? (meta.sortKey ?? col.id) : col.id,
          label: meta.label ?? headerText,
        };
      });
  }, [allColumns, manualSorting]);

  const activeMobileSortKey = manualSorting ? (sortBy ?? '') : (effectiveSorting[0]?.id ?? '');
  const activeMobileSortDir: 'asc' | 'desc' = manualSorting
    ? (sortDir ?? 'desc')
    : effectiveSorting[0]?.desc
      ? 'desc'
      : 'asc';

  const handlePageSelect = React.useCallback(
    (targetPage: number) => {
      const safe = Math.min(Math.max(1, targetPage), totalPages);
      if (manualPagination) {
        onPageChange?.(safe);
      } else {
        setLocalPagination((prev) => ({ ...prev, pageIndex: safe - 1 }));
      }
    },
    [manualPagination, onPageChange, totalPages],
  );

  const handlePageSizeSelect = React.useCallback(
    (nextSize: number) => {
      if (manualPagination) {
        onPageSizeChange?.(nextSize);
      } else {
        setLocalPagination({ pageIndex: 0, pageSize: nextSize });
      }
    },
    [manualPagination, onPageSizeChange],
  );

  const hasHiddenColumns = hideableColumns.some((col) => !col.getIsVisible());
  const showUpdatingBar = isFetching && !isLoading;

  const rangeFrom = resolvedTotalCount === 0 ? 0 : (clampedPage - 1) * effectivePageSize + 1;
  const rangeTo =
    resolvedTotalCount === 0 ? 0 : Math.min(clampedPage * effectivePageSize, resolvedTotalCount);
  const recordUnit = resolvedTotalCount === 1 ? labels.recordsSingular : labels.recordsPlural;

  const cellPaddingClass =
    density === 'compact' ? 'px-3 py-2 text-[13px] leading-snug' : 'px-4 py-3.5 text-sm';
  const headPaddingClass = density === 'compact' ? 'px-3 py-2.5' : 'px-4 py-3';

  const hasMobileCards = Boolean(renderMobileCard);
  const shouldRenderMobile = hasMobileCards && isDesktop === false;
  const awaitingViewportHydration = hasMobileCards && isDesktop === null;

  const shouldRenderToolbar =
    showToolbar &&
    (Boolean(toolbarLeft) ||
      (hasActiveFilters && Boolean(onResetFilters)) ||
      enableDensityToggle ||
      (enableColumnVisibility && hideableColumns.length > 0 && !shouldRenderMobile));

  const showPaginationFooter =
    !isLoading &&
    !awaitingViewportHydration &&
    !errorMessage &&
    resolvedTotalCount > 0 &&
    (!hidePaginationWhenSinglePage || totalPages > 1);

  return (
    <div
      data-slot="data-table"
      data-table-id={tableId}
      data-density={density}
      data-testid={testId ?? `data-table-${tableId}`}
      className={cn(
        'relative overflow-hidden rounded-xl border border-slate-200/90 bg-card shadow-xs',
        className,
      )}
    >
      {showUpdatingBar ? (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100"
        >
          <div className="h-full w-2/5 animate-pulse rounded-full bg-primary" />
        </div>
      ) : null}

      {shouldRenderToolbar ? (
        <DataTableToolbar
          tableId={tableId}
          toolbarLeft={toolbarLeft}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={onResetFilters}
          showUpdatingBar={showUpdatingBar}
          shouldRenderMobile={shouldRenderMobile}
          sortOptions={sortOptions}
          activeMobileSortKey={activeMobileSortKey}
          activeMobileSortDir={activeMobileSortDir}
          onMobileSortKeyChange={(key) => {
            if (manualSorting) {
              onSortChange?.(key, activeMobileSortDir);
            } else {
              setLocalSorting([{ id: key, desc: activeMobileSortDir === 'desc' }]);
            }
          }}
          onMobileSortDirToggle={() => {
            const targetKey = activeMobileSortKey || sortOptions[0]?.key;
            if (!targetKey) return;
            const nextDir = activeMobileSortDir === 'asc' ? 'desc' : 'asc';
            if (manualSorting) {
              onSortChange?.(targetKey, nextDir);
            } else {
              setLocalSorting([{ id: targetKey, desc: nextDir === 'desc' }]);
            }
          }}
          enableDensityToggle={enableDensityToggle}
          density={density}
          onDensityChange={handleDensityChange}
          enableColumnVisibility={enableColumnVisibility}
          hideableColumns={hideableColumns}
          hasHiddenColumns={hasHiddenColumns}
          onColumnVisibilityChange={handleColumnVisibilityChange}
          labels={labels}
        />
      ) : null}

      {errorMessage ? (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-10 text-center">
          <p className="text-sm font-semibold text-destructive">{errorMessage}</p>
          {onRetry ? (
            <Button type="button" variant="outline" size="default" onClick={onRetry}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>{labels.retry}</span>
            </Button>
          ) : null}
        </div>
      ) : isLoading || awaitingViewportHydration ? (
        <DataTableSkeleton
          table={table}
          skeletonRowCount={skeletonRowCount}
          headPaddingClass={headPaddingClass}
          cellPaddingClass={cellPaddingClass}
          hasMobileCards={hasMobileCards}
        />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
          {emptyIcon ? (
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600">
              {emptyIcon}
            </div>
          ) : null}
          <p className="text-base font-semibold text-slate-900">{emptyTitle}</p>
          {emptyDescription ? (
            <p className="max-w-md text-sm text-slate-600">{emptyDescription}</p>
          ) : null}
          {emptyAction ? <div className="mt-2">{emptyAction}</div> : null}
        </div>
      ) : shouldRenderMobile && renderMobileCard ? (
        <div
          className={cn(
            'divide-y divide-slate-200/80 transition-opacity duration-150',
            showUpdatingBar && 'opacity-65',
          )}
        >
          {rows.map((row: Row<TData>) => (
            <div key={row.id} className="p-3.5">
              {renderMobileCard(row.original)}
            </div>
          ))}
        </div>
      ) : (
        <div
          className={cn(
            'relative w-full overflow-x-auto transition-opacity duration-150',
            maxBodyHeightClassName && `${maxBodyHeightClassName} overflow-y-auto`,
            showUpdatingBar && 'opacity-65',
          )}
        >
          <table className="w-full border-collapse text-sm">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50/95 backdrop-blur-xs">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const meta = readColumnMeta(header.column.columnDef);
                    const canSort = header.column.getCanSort();
                    const sortDirection = header.column.getIsSorted();
                    const ariaSort: 'ascending' | 'descending' | 'none' | undefined = canSort
                      ? sortDirection === 'asc'
                        ? 'ascending'
                        : sortDirection === 'desc'
                          ? 'descending'
                          : 'none'
                      : undefined;
                    const alignClass =
                      meta.align === 'right'
                        ? 'text-right'
                        : meta.align === 'center'
                          ? 'text-center'
                          : 'text-left';
                    const buttonJustify =
                      meta.align === 'right'
                        ? 'ml-auto justify-end'
                        : meta.align === 'center'
                          ? 'mx-auto justify-center'
                          : 'justify-start';

                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={ariaSort}
                        className={cn(
                          'text-xs font-semibold tracking-wider text-slate-600 uppercase whitespace-nowrap select-none',
                          headPaddingClass,
                          alignClass,
                          meta.headerClassName,
                        )}
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className={cn(
                              'group inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-0.5 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                              sortDirection && 'text-slate-900',
                              buttonJustify,
                            )}
                          >
                            <span>
                              {flexRender(header.column.columnDef.header, header.getContext())}
                            </span>
                            {sortDirection === 'asc' ? (
                              <ArrowUp
                                className="h-3.5 w-3.5 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                            ) : sortDirection === 'desc' ? (
                              <ArrowDown
                                className="h-3.5 w-3.5 shrink-0 text-primary"
                                aria-hidden="true"
                              />
                            ) : (
                              <ArrowUpDown
                                className="h-3.5 w-3.5 shrink-0 text-slate-500 transition-colors group-hover:text-slate-700"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-slate-100 bg-card">
              {rows.map((row) => {
                const subRowContent = renderSubRow ? renderSubRow(row.original) : null;
                return (
                  <React.Fragment key={row.id}>
                    <tr
                      data-testid={getRowTestId?.(row.original)}
                      className={cn(
                        'transition-colors hover:bg-blue-50/40',
                        getRowClassName?.(row.original),
                      )}
                    >
                      {row.getVisibleCells().map((cell) => {
                        const meta = readColumnMeta(cell.column.columnDef);
                        const alignClass =
                          meta.align === 'right'
                            ? 'text-right'
                            : meta.align === 'center'
                              ? 'text-center'
                              : 'text-left';
                        return (
                          <td
                            key={cell.id}
                            className={cn(
                              'align-middle text-slate-800',
                              cellPaddingClass,
                              alignClass,
                              meta.cellClassName,
                            )}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        );
                      })}
                    </tr>
                    {subRowContent ? (
                      <tr className="bg-slate-50/50">
                        <td colSpan={visibleColumnCount} className="px-4 py-2.5">
                          {subRowContent}
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {showPaginationFooter ? (
        <DataTablePagination
          tableId={tableId}
          rangeFrom={rangeFrom}
          rangeTo={rangeTo}
          totalCount={resolvedTotalCount}
          recordUnit={recordUnit}
          currentPage={clampedPage}
          totalPages={totalPages}
          pageSize={effectivePageSize}
          pageSizeOptions={pageSizeOptions}
          onPageSelect={handlePageSelect}
          onPageSizeSelect={handlePageSizeSelect}
          labels={labels}
        />
      ) : null}
    </div>
  );
}

export {
  type ColumnDef,
  type DataTableColumnMeta,
  type DataTableDensity,
  type DataTableLabels,
  type DataTableProps,
  type DataTableSortOption,
  DEFAULT_DATA_TABLE_LABELS,
};
