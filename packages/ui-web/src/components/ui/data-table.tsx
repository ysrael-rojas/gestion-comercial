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
  type VisibilityState,
} from '@tanstack/react-table';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns3,
  RotateCcw,
  Rows3,
  Rows4,
} from 'lucide-react';
import { Popover as PopoverPrimitive } from 'radix-ui';
import * as React from 'react';
import { cn } from '../../utils';
import { Button } from './button';
import { Skeleton } from './skeleton';

export type DataTableDensity = 'normal' | 'compact';

export interface DataTableColumnMeta {
  /** Alineación horizontal de cabecera y celda. */
  align?: 'left' | 'right' | 'center';
  /** Etiqueta legible para el selector de columnas visibles y ordenamiento móvil. */
  label?: string;
  /** Clases adicionales para `<th>`. */
  headerClassName?: string;
  /** Clases adicionales para `<td>`. */
  cellClassName?: string;
  /** Clave enviada al servidor cuando `manualSorting` está activo. */
  sortKey?: string;
  /** Permite ocultar la columna desde el menú «Columnas». Por defecto `true`. */
  hideable?: boolean;
}

export interface DataTableLabels {
  showingRange: (from: number, to: number, total: number) => string;
  recordsSingular: string;
  recordsPlural: string;
  emptyCount: string;
  rowsPerPage: string;
  columnsButton: string;
  columnsReset: string;
  columnsTitle: string;
  densityLabel: string;
  densityNormal: string;
  densityCompact: string;
  firstPage: string;
  previousPage: string;
  nextPage: string;
  lastPage: string;
  pageOf: (page: number, totalPages: number) => string;
  sortByMobile: string;
  clearFilters: string;
  updating: string;
}

export const DEFAULT_DATA_TABLE_LABELS: DataTableLabels = {
  showingRange: (from, to, total) => `Mostrando ${from}–${to} de ${total}`,
  recordsSingular: 'registro',
  recordsPlural: 'registros',
  emptyCount: '0 registros',
  rowsPerPage: 'Filas por página',
  columnsButton: 'Columnas',
  columnsReset: 'Restablecer',
  columnsTitle: 'Columnas visibles',
  densityLabel: 'Densidad',
  densityNormal: 'Normal',
  densityCompact: 'Compacta',
  firstPage: 'Primera página',
  previousPage: 'Anterior',
  nextPage: 'Siguiente',
  lastPage: 'Última página',
  pageOf: (page, totalPages) => `Página ${page} de ${totalPages}`,
  sortByMobile: 'Ordenar por',
  clearFilters: 'Limpiar filtros',
  updating: 'Actualizando...',
};

export interface DataTableSortOption {
  key: string;
  label: string;
}

export interface DataTableProps<TData> {
  /** Identificador estable para persistir columnas visibles en `localStorage`. */
  tableId: string;
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  getRowId?: (row: TData, index: number) => string;
  getRowTestId?: (row: TData) => string;
  getRowClassName?: (row: TData) => string;

  // Paginación
  manualPagination?: boolean;
  /** Página actual (1-based). */
  page?: number;
  pageSize?: number;
  defaultPageSize?: number;
  totalCount?: number;
  pageSizeOptions?: number[];
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;

  // Ordenamiento
  manualSorting?: boolean;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  onSortChange?: (sortBy: string, sortDir: 'asc' | 'desc') => void;

  // Estados de carga y error
  isLoading?: boolean;
  isFetching?: boolean;
  errorMessage?: string | null;
  skeletonRowCount?: number;

  // Barra de herramientas
  showToolbar?: boolean;
  toolbarLeft?: React.ReactNode;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
  enableDensityToggle?: boolean;
  enableColumnVisibility?: boolean;
  defaultDensity?: DataTableDensity;

  // Estado vacío
  emptyIcon?: React.ReactNode;
  emptyTitle: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;

  // Responsive y expansión opcional
  renderMobileCard?: (row: TData) => React.ReactNode;
  renderSubRow?: (row: TData) => React.ReactNode;

  // Visual y etiquetas
  maxBodyHeightClassName?: string;
  className?: string;
  labels?: Partial<DataTableLabels>;
  hidePaginationWhenSinglePage?: boolean;
  testId?: string;
}

const DENSITY_STORAGE_KEY = 'gc.table.density';
const DEFAULT_PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

function readMeta(columnDef: unknown): DataTableColumnMeta {
  if (
    columnDef &&
    typeof columnDef === 'object' &&
    'meta' in columnDef &&
    columnDef.meta &&
    typeof columnDef.meta === 'object'
  ) {
    return columnDef.meta as DataTableColumnMeta;
  }
  return {};
}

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

function useIsDesktop(): boolean | null {
  const [isDesktop, setIsDesktop] = React.useState<boolean | null>(null);

  React.useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return isDesktop;
}

/** Calcula los números de página a mostrar con elipsis para mantener el footer limpio. */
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
  const [density, setDensity] = React.useState<DataTableDensity>(defaultDensity);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [localSorting, setLocalSorting] = React.useState<SortingState>([]);
  const [localPagination, setLocalPagination] = React.useState<PaginationState>({
    pageIndex: 0,
    pageSize: pageSize ?? defaultPageSize,
  });

  // Hydrate persisted preferences after mount to prevent SSR hydration mismatch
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

  const effectivePageSize = manualPagination
    ? (pageSize ?? defaultPageSize)
    : localPagination.pageSize;
  const effectivePage = manualPagination ? Math.max(1, page ?? 1) : localPagination.pageIndex + 1;
  const resolvedTotalCount = manualPagination ? (totalCount ?? data.length) : data.length;
  const totalPages = Math.max(1, Math.ceil(resolvedTotalCount / Math.max(1, effectivePageSize)));
  const clampedPage = Math.min(effectivePage, totalPages);

  // Build effective SortingState
  const effectiveSorting = React.useMemo<SortingState>(() => {
    if (manualSorting) {
      if (!sortBy) return [];
      const matchingCol = columns.find((col) => {
        const meta = readMeta(col);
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
        const meta = readMeta(matchingCol);
        const resolvedKey = meta.sortKey ?? first.id;
        onSortChange?.(resolvedKey, first.desc ? 'desc' : 'asc');
      } else {
        setLocalSorting(next);
        setLocalPagination((prev) => ({ ...prev, pageIndex: 0 }));
      }
    },
    [columns, effectiveSorting, manualSorting, onSortChange, sortBy, sortDir],
  );

  const normalizedColumns = React.useMemo<ColumnDef<TData, unknown>[]>(() => {
    return columns.map((col) => {
      const meta = readMeta(col);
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
        const meta = readMeta(col.columnDef);
        const headerText = typeof col.columnDef.header === 'string' ? col.columnDef.header : col.id;
        return {
          key: manualSorting ? (meta.sortKey ?? col.id) : col.id,
          label: meta.label ?? headerText,
        };
      });
  }, [allColumns, manualSorting]);

  const activeMobileSortKey = React.useMemo(() => {
    if (manualSorting) return sortBy ?? '';
    return effectiveSorting[0]?.id ?? '';
  }, [effectiveSorting, manualSorting, sortBy]);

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
  const pageItems = buildPageItems(clampedPage, totalPages);

  const cellPaddingClass =
    density === 'compact' ? 'px-3 py-2 text-[13px] leading-snug' : 'px-4 py-3.5 text-sm';
  const headPaddingClass = density === 'compact' ? 'px-3 py-2.5' : 'px-4 py-3';

  const shouldRenderMobile = Boolean(renderMobileCard) && isDesktop === false;
  const shouldRenderToolbar =
    showToolbar &&
    (Boolean(toolbarLeft) ||
      (hasActiveFilters && Boolean(onResetFilters)) ||
      enableDensityToggle ||
      (enableColumnVisibility && hideableColumns.length > 0 && !shouldRenderMobile));

  const showPaginationFooter =
    !isLoading &&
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
      {/* Barra sutil de progreso al cambiar de página, filtro u orden */}
      {showUpdatingBar ? (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100"
        >
          <div className="h-full w-2/5 animate-pulse rounded-full bg-primary" />
        </div>
      ) : null}

      {/* Toolbar integrada */}
      {shouldRenderToolbar ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 bg-slate-50/70 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {toolbarLeft}
            {hasActiveFilters && onResetFilters ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={onResetFilters}
                className="text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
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
            {/* Selector de ordenamiento solo en vista móvil */}
            {shouldRenderMobile && sortOptions.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <label htmlFor={`${tableId}-mobile-sort`} className="sr-only">
                  {labels.sortByMobile}
                </label>
                <select
                  id={`${tableId}-mobile-sort`}
                  value={activeMobileSortKey}
                  onChange={(event) => {
                    const key = event.target.value;
                    if (!key) return;
                    if (manualSorting) {
                      onSortChange?.(key, activeMobileSortDir);
                    } else {
                      setLocalSorting([{ id: key, desc: activeMobileSortDir === 'desc' }]);
                    }
                  }}
                  className="h-9 rounded-lg border border-slate-300 bg-card px-2.5 text-xs font-medium text-slate-700 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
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
                  size="icon-xs"
                  aria-label={
                    activeMobileSortDir === 'asc' ? 'Orden descendente' : 'Orden ascendente'
                  }
                  onClick={() => {
                    const targetKey = activeMobileSortKey || sortOptions[0]?.key;
                    if (!targetKey) return;
                    const nextDir = activeMobileSortDir === 'asc' ? 'desc' : 'asc';
                    if (manualSorting) {
                      onSortChange?.(targetKey, nextDir);
                    } else {
                      setLocalSorting([{ id: targetKey, desc: nextDir === 'desc' }]);
                    }
                  }}
                  className="h-9 w-9 border-slate-300"
                >
                  {activeMobileSortDir === 'asc' ? (
                    <ArrowUp className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  ) : (
                    <ArrowDown className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  )}
                </Button>
              </div>
            ) : null}

            {/* Selector segmentado de densidad (solo escritorio) */}
            {enableDensityToggle && !shouldRenderMobile ? (
              <fieldset
                aria-label={labels.densityLabel}
                data-testid={`data-table-density-${tableId}`}
                className="inline-flex items-center rounded-lg border border-slate-300/90 bg-card p-0.5 shadow-2xs"
              >
                <button
                  type="button"
                  onClick={() => handleDensityChange('normal')}
                  aria-pressed={density === 'normal'}
                  title={labels.densityNormal}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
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
                  onClick={() => handleDensityChange('compact')}
                  aria-pressed={density === 'compact'}
                  title={labels.densityCompact}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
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

            {/* Menú de columnas visibles (Popover Radix UI, solo escritorio) */}
            {enableColumnVisibility && hideableColumns.length > 0 && !shouldRenderMobile ? (
              <PopoverPrimitive.Root>
                <PopoverPrimitive.Trigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-testid={`data-table-columns-${tableId}`}
                    className={cn(
                      'h-8 border-slate-300/90 bg-card px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900',
                      hasHiddenColumns && 'border-primary/50 text-primary',
                    )}
                  >
                    <Columns3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{labels.columnsButton}</span>
                    {hasHiddenColumns ? (
                      <span className="rounded-full bg-primary/10 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-primary tabular-nums">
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
                          onClick={() => handleColumnVisibilityChange({})}
                          className="cursor-pointer text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {labels.columnsReset}
                        </button>
                      ) : null}
                    </div>
                    <div className="mt-1.5 max-h-64 space-y-0.5 overflow-y-auto">
                      {hideableColumns.map((col) => {
                        const meta = readMeta(col.columnDef);
                        const headerLabel =
                          meta.label ??
                          (typeof col.columnDef.header === 'string'
                            ? col.columnDef.header
                            : col.id);
                        const visible = col.getIsVisible();
                        return (
                          <button
                            key={col.id}
                            type="button"
                            role="menuitemcheckbox"
                            aria-checked={visible}
                            onClick={() => col.toggleVisibility(!visible)}
                            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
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
      ) : null}

      {/* Contenido principal: Error / Loading / Empty / Tabla o Tarjetas */}
      {errorMessage ? (
        <div className="px-6 py-10 text-center">
          <p className="text-sm font-semibold text-destructive">{errorMessage}</p>
        </div>
      ) : isLoading ? (
        shouldRenderMobile ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: Math.min(skeletonRowCount, 4) }).map((_, idx) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
                key={idx}
                className="space-y-2.5 rounded-xl border border-slate-200/80 p-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-5 w-20" />
                </div>
                <Skeleton className="h-4 w-48" />
                <div className="flex items-center justify-between gap-2 pt-1">
                  <Skeleton className="h-5 w-24 rounded-full" />
                  <Skeleton className="h-8 w-20 rounded-lg" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/95">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const meta = readMeta(header.column.columnDef);
                      const alignClass =
                        meta.align === 'right'
                          ? 'text-right'
                          : meta.align === 'center'
                            ? 'text-center'
                            : 'text-left';
                      return (
                        <th
                          key={header.id}
                          className={cn(
                            'text-[11px] font-semibold tracking-wider text-slate-600 uppercase whitespace-nowrap',
                            headPaddingClass,
                            alignClass,
                            meta.headerClassName,
                          )}
                        >
                          {header.isPlaceholder
                            ? null
                            : flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Array.from({ length: skeletonRowCount }).map((_, rowIdx) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
                  <tr key={rowIdx}>
                    {table.getVisibleLeafColumns().map((col, colIdx) => {
                      const meta = readMeta(col.columnDef);
                      return (
                        <td key={col.id} className={cellPaddingClass}>
                          <Skeleton
                            className={cn(
                              'h-4',
                              meta.align === 'right'
                                ? 'ml-auto w-20'
                                : colIdx === 0
                                  ? 'w-28'
                                  : 'w-32',
                            )}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
          {emptyIcon ? (
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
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
                    const meta = readMeta(header.column.columnDef);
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
                          'text-[11px] font-semibold tracking-wider text-slate-600 uppercase whitespace-nowrap select-none',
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
                                className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-colors group-hover:text-slate-600"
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
                        const meta = readMeta(cell.column.columnDef);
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

      {/* Footer de paginación numerada integrado */}
      {showPaginationFooter ? (
        <div
          data-testid={`data-table-pagination-${tableId}`}
          className="flex flex-col gap-3 border-t border-slate-200/80 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
        >
          {/* Rango y total de registros */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 sm:text-sm">
            <p className="tabular-nums" aria-live="polite">
              {labels
                .showingRange(rangeFrom, rangeTo, resolvedTotalCount)
                .replace(`${rangeFrom}–${rangeTo}`, '') ===
              `Mostrando  de ${resolvedTotalCount}` ? (
                <>
                  Mostrando{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {rangeFrom}–{rangeTo}
                  </span>{' '}
                  de{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {resolvedTotalCount}
                  </span>{' '}
                  {recordUnit}
                </>
              ) : (
                <>
                  <span className="font-medium text-slate-800">
                    {labels.showingRange(rangeFrom, rangeTo, resolvedTotalCount)}
                  </span>{' '}
                  {recordUnit}
                </>
              )}
            </p>

            {/* Selector de filas por página */}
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
                value={effectivePageSize}
                onChange={(event) => handlePageSizeSelect(Number(event.target.value))}
                className="h-9 cursor-pointer rounded-lg border border-slate-300 bg-card px-2 font-mono text-xs font-semibold text-slate-800 tabular-nums transition-colors hover:border-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              >
                {pageSizeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Controles de paginación */}
          {totalPages > 1 ? (
            <nav
              aria-label="Paginación"
              className="flex flex-wrap items-center justify-between gap-1.5 sm:justify-end"
            >
              {/* Versión móvil compacta */}
              <div className="flex w-full items-center justify-between gap-2 sm:hidden">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handlePageSelect(clampedPage - 1)}
                  disabled={clampedPage <= 1}
                  className="min-h-11 border-slate-300 bg-card"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{labels.previousPage}</span>
                </Button>
                <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
                  {labels.pageOf(clampedPage, totalPages)}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handlePageSelect(clampedPage + 1)}
                  disabled={clampedPage >= totalPages}
                  className="min-h-11 border-slate-300 bg-card"
                >
                  <span>{labels.nextPage}</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>

              {/* Versión escritorio con números y elipsis */}
              <div className="hidden items-center gap-1 sm:flex">
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label={labels.firstPage}
                  onClick={() => handlePageSelect(1)}
                  disabled={clampedPage <= 1}
                  className="h-9 w-9 border-slate-300 bg-card text-slate-700"
                >
                  <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label={labels.previousPage}
                  onClick={() => handlePageSelect(clampedPage - 1)}
                  disabled={clampedPage <= 1}
                  className="h-9 w-9 border-slate-300 bg-card text-slate-700"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>

                {pageItems.map((item) =>
                  typeof item === 'string' ? (
                    <span
                      key={item}
                      aria-hidden="true"
                      className="flex h-9 w-7 items-center justify-center text-xs font-semibold text-slate-400 select-none"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => handlePageSelect(item)}
                      aria-current={item === clampedPage ? 'page' : undefined}
                      aria-label={`Página ${item}`}
                      className={cn(
                        'inline-flex h-9 min-w-9 cursor-pointer items-center justify-center rounded-lg border px-2 font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
                        item === clampedPage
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
                  onClick={() => handlePageSelect(clampedPage + 1)}
                  disabled={clampedPage >= totalPages}
                  className="h-9 w-9 border-slate-300 bg-card text-slate-700"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label={labels.lastPage}
                  onClick={() => handlePageSelect(totalPages)}
                  disabled={clampedPage >= totalPages}
                  className="h-9 w-9 border-slate-300 bg-card text-slate-700"
                >
                  <ChevronsRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </nav>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export type { ColumnDef };
