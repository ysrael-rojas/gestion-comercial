import type { ColumnDef } from '@tanstack/react-table';
import type * as React from 'react';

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
  retry: string;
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
  retry: 'Reintentar',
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
  onRetry?: () => void;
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

export function readColumnMeta(columnDef: unknown): DataTableColumnMeta {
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
