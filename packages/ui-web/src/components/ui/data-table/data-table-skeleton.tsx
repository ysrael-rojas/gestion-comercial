'use client';

import { flexRender, type Table } from '@tanstack/react-table';
import { cn } from '../../../utils';
import { Skeleton } from '../skeleton';
import { readColumnMeta } from './types';

interface DataTableSkeletonProps<TData> {
  table: Table<TData>;
  skeletonRowCount: number;
  headPaddingClass: string;
  cellPaddingClass: string;
  hasMobileCards: boolean;
}

export function DataTableSkeleton<TData>({
  table,
  skeletonRowCount,
  headPaddingClass,
  cellPaddingClass,
  hasMobileCards,
}: DataTableSkeletonProps<TData>) {
  return (
    <>
      {hasMobileCards ? (
        <div className="space-y-3 p-4 md:hidden">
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
                <Skeleton className="h-9 w-24 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className={cn('overflow-x-auto', hasMobileCards && 'hidden md:block')}>
        <table className="w-full border-collapse text-sm">
          <thead className="border-b border-slate-200 bg-slate-50/95">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const meta = readColumnMeta(header.column.columnDef);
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
                        'text-xs font-semibold tracking-wider text-slate-600 uppercase whitespace-nowrap',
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
                  const meta = readColumnMeta(col.columnDef);
                  return (
                    <td key={col.id} className={cellPaddingClass}>
                      <Skeleton
                        className={cn(
                          'h-4',
                          meta.align === 'right' ? 'ml-auto w-20' : colIdx === 0 ? 'w-28' : 'w-32',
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
    </>
  );
}
