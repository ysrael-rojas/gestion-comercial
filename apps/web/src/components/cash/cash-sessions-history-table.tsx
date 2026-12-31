'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Money } from '@gestion-comercial/domain';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  type ColumnDef,
  DataTable,
  Separator,
} from '@gestion-comercial/ui-web';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import type { CashSession } from '../../lib/api';
import { currencySymbol, formatLimaDateTime, formatLimaTime } from '../../lib/format';

export type CashHistorySortKey = 'openedAt' | 'closedAt' | 'difference' | 'status';

export interface CashSessionsHistoryTableProps {
  items: CashSession[];
  totalCount: number;
  page: number;
  pageSize: number;
  sortBy: CashHistorySortKey;
  sortDir: 'asc' | 'desc';
  isLoading: boolean;
  isFetching: boolean;
  errorMessage: string | null;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onSortChange: (sortBy: CashHistorySortKey, sortDir: 'asc' | 'desc') => void;
  onRetry: () => void;
}

function formatDifferenceLabel(currency: 'PEN' | 'USD', diffAmount: string): string {
  const symbol = currencySymbol(currency);
  const diffMoney = Money.fromString(diffAmount);
  if (diffMoney.isZero()) {
    return UI_COPY.cash.matchLabel;
  }
  const prefix = diffMoney.isPositive() ? UI_COPY.cash.surplusPrefix : UI_COPY.cash.shortagePrefix;
  return `${prefix} ${symbol} ${diffMoney.abs().toFixed()}`;
}

export function CashSessionsHistoryTable({
  items,
  totalCount,
  page,
  pageSize,
  sortBy,
  sortDir,
  isLoading,
  isFetching,
  errorMessage,
  onPageChange,
  onPageSizeChange,
  onSortChange,
  onRetry,
}: CashSessionsHistoryTableProps) {
  const columns = useMemo<ColumnDef<CashSession, unknown>[]>(
    () => [
      {
        id: 'accountName',
        accessorKey: 'accountName',
        enableSorting: false,
        meta: { label: 'Caja', hideable: false },
        header: 'Caja',
        cell: ({ row }) => {
          const item = row.original;
          const diffMoney =
            item.differenceAmount !== null ? Money.fromString(item.differenceAmount) : null;
          return (
            <div className="space-y-1">
              <p className="text-sm font-bold text-foreground">{item.accountName}</p>
              {item.adjustment ? (
                <div className="space-y-0.5 text-xs text-muted-foreground">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                    <Badge variant="info">{UI_COPY.cash.adjustmentRegisteredBadge}</Badge>
                    <span>{item.adjustment.reason}</span>
                  </div>
                  <p>
                    {UI_COPY.cash.approvedByPrefix} {item.adjustment.approvedByName}
                  </p>
                </div>
              ) : item.status === 'closed' && diffMoney && !diffMoney.isZero() ? (
                <p className="text-xs font-medium text-amber-900">
                  {UI_COPY.cash.adjustmentLeftBadge}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'status',
        accessorKey: 'status',
        meta: { label: 'Estado', sortKey: 'status' },
        header: 'Estado',
        cell: ({ row }) => {
          const isClosed = row.original.status === 'closed';
          return (
            <Badge variant={isClosed ? 'default' : 'success'}>
              {isClosed ? UI_COPY.cash.closedSessionBadge : UI_COPY.cash.openSessionBadge}
            </Badge>
          );
        },
      },
      {
        id: 'openedAt',
        accessorKey: 'openedAt',
        meta: { label: 'Apertura', sortKey: 'openedAt' },
        header: 'Apertura',
        cell: ({ row }) => {
          const item = row.original;
          const symbol = currencySymbol(item.currency);
          return (
            <div className="space-y-0.5 text-xs">
              <p className="font-mono font-medium text-foreground tabular-nums">
                {formatLimaDateTime(item.openedAt)}
              </p>
              <p className="text-muted-foreground">
                {item.openedByName} ·{' '}
                <span className="font-mono tabular-nums">
                  {symbol} {item.openingAmount}
                </span>
              </p>
            </div>
          );
        },
      },
      {
        id: 'closedAt',
        accessorKey: 'closedAt',
        meta: { label: 'Cierre', sortKey: 'closedAt' },
        header: 'Cierre',
        cell: ({ row }) => {
          const item = row.original;
          if (!item.closedAt) return <span className="text-xs text-muted-foreground">—</span>;
          return (
            <div className="space-y-0.5 text-xs">
              <p className="font-mono font-medium text-foreground tabular-nums">
                {formatLimaTime(item.closedAt)}
              </p>
              <p className="text-muted-foreground">{item.closedByName}</p>
            </div>
          );
        },
      },
      {
        id: 'amounts',
        enableSorting: false,
        meta: { label: 'Esperado / Contado', align: 'right' },
        header: 'Esperado / Contado',
        cell: ({ row }) => {
          const item = row.original;
          if (item.status !== 'closed') {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          const symbol = currencySymbol(item.currency);
          return (
            <div className="font-mono text-xs tabular-nums">
              <p className="text-muted-foreground">
                {UI_COPY.cash.expectedTitle}: {symbol} {item.expectedAmount}
              </p>
              <p className="font-bold text-foreground">
                {UI_COPY.cash.countedTotalLabel}: {symbol} {item.countedAmount}
              </p>
            </div>
          );
        },
      },
      {
        id: 'difference',
        accessorKey: 'differenceAmount',
        meta: { label: 'Diferencia', sortKey: 'difference', align: 'right' },
        header: 'Diferencia',
        cell: ({ row }) => {
          const item = row.original;
          if (item.differenceAmount === null) {
            return <span className="text-xs text-muted-foreground">—</span>;
          }
          const diffMoney = Money.fromString(item.differenceAmount);
          const diffLabel = formatDifferenceLabel(item.currency, item.differenceAmount);
          return (
            <Badge variant={diffMoney.isZero() ? 'success' : 'warning'} className="gap-1">
              {diffMoney.isZero() ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="font-mono tabular-nums">{diffLabel}</span>
            </Badge>
          );
        },
      },
    ],
    [],
  );

  const renderMobileCard = useCallback((item: CashSession) => {
    const symbol = currencySymbol(item.currency);
    const isClosed = item.status === 'closed';
    const diffMoney =
      item.differenceAmount !== null ? Money.fromString(item.differenceAmount) : null;
    const diffLabel =
      item.differenceAmount !== null
        ? formatDifferenceLabel(item.currency, item.differenceAmount)
        : null;

    return (
      <div className="space-y-2" data-testid={`cash-history-item-${item.id}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={isClosed ? 'default' : 'success'}>
              {isClosed ? UI_COPY.cash.closedSessionBadge : UI_COPY.cash.openSessionBadge}
            </Badge>
            <span className="text-sm font-bold text-foreground">{item.accountName}</span>
          </div>
          {diffLabel ? (
            <Badge variant={diffMoney?.isZero() ? 'success' : 'warning'} className="gap-1">
              <span>{diffLabel}</span>
            </Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {UI_COPY.cash.openedAtPrefix} {formatLimaDateTime(item.openedAt)} ·{' '}
          <strong className="text-foreground">{item.openedByName}</strong> ({symbol}{' '}
          {item.openingAmount})
        </p>
        {isClosed ? (
          <p className="font-mono text-xs tabular-nums">
            {UI_COPY.cash.expectedTitle}: {symbol} {item.expectedAmount} ·{' '}
            {UI_COPY.cash.countedTotalLabel}: {symbol} {item.countedAmount}
          </p>
        ) : null}
        {item.adjustment ? (
          <div className="rounded-lg border border-border/80 bg-muted/40 px-3 py-2 text-xs text-foreground">
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              <Badge variant="info">{UI_COPY.cash.adjustmentRegisteredBadge}</Badge>
              <span>{item.adjustment.reason}</span>
            </div>
            <p className="mt-1 text-muted-foreground">
              {UI_COPY.cash.approvedByPrefix} {item.adjustment.approvedByName}
            </p>
          </div>
        ) : isClosed && diffMoney && !diffMoney.isZero() ? (
          <p className="text-xs font-medium text-amber-900">{UI_COPY.cash.adjustmentLeftBadge}</p>
        ) : null}
      </div>
    );
  }, []);

  return (
    <Card data-testid="cash-sessions-history">
      <CardHeader>
        <CardTitle className="text-xl">{UI_COPY.cash.historyTitle}</CardTitle>
        <CardDescription>{UI_COPY.cash.historySubtitle}</CardDescription>
      </CardHeader>
      <Separator />
      <CardContent className="pt-5">
        <DataTable
          tableId="cash-sessions"
          columns={columns}
          data={items}
          getRowId={(row) => row.id}
          getRowTestId={(row) => `cash-history-item-${row.id}`}
          manualPagination
          page={page}
          pageSize={pageSize}
          totalCount={totalCount}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
          manualSorting
          sortBy={sortBy}
          sortDir={sortDir}
          onSortChange={(nextKey, nextDir) => onSortChange(nextKey as CashHistorySortKey, nextDir)}
          isLoading={isLoading}
          isFetching={isFetching}
          errorMessage={errorMessage}
          onRetry={onRetry}
          toolbarLeft={
            <span className="text-xs font-semibold text-slate-700 tabular-nums">
              {totalCount} {totalCount === 1 ? 'sesión' : 'sesiones'}
            </span>
          }
          emptyTitle={UI_COPY.cash.historyEmptyTitle}
          emptyDescription={UI_COPY.cash.historyEmptyDescription}
          labels={UI_COPY.dataTable}
          renderMobileCard={renderMobileCard}
        />
      </CardContent>
    </Card>
  );
}
