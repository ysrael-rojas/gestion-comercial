'use client';

import { OBLIGATION_STATUS_LABELS, PAYMENT_STATUS_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Money } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  type ColumnDef,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@gestion-comercial/ui-web';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  Clock3,
  FileText,
  Info,
  Layers,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchObligations,
  fetchPaymentReceipt,
  type MeResponse,
  type ObligationListItem,
  type ObligationPaymentSummary,
  type PaymentReceipt,
  reversePaymentItem,
} from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { useUrlTableState } from '../../lib/use-url-table-state';
import { BatchPaymentDialog } from '../payments/batch-payment-dialog';
import { PaymentReceiptDialog } from '../payments/payment-receipt-dialog';
import { RecordPaymentDialog } from '../payments/record-payment-dialog';

type FilterTab = 'open' | 'overdue' | 'partial' | 'settled' | 'all';
const OBLIGATION_SORT_KEYS = [
  'dueDate',
  'counterpartyName',
  'remainingAmount',
  'expectedAmount',
  'status',
] as const;
type ObligationSortKey = (typeof OBLIGATION_SORT_KEYS)[number];

function createIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatMoney(currency: 'PEN' | 'USD', amount: string): string {
  const symbol = currency === 'USD' ? 'US$' : 'S/';
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) {
    return `${symbol} ${amount}`;
  }
  const formatted = new Intl.NumberFormat('es-PE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
  return `${symbol} ${formatted}`;
}

function formatLimaHHMM(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return '--:--';
  }
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

interface ObligationsViewProps {
  me: MeResponse;
  kind: 'receivable' | 'payable';
}

export function ObligationsView({ me, kind }: ObligationsViewProps) {
  const copy = UI_COPY.obligations;
  const receiptCopy = UI_COPY.paymentReceipt;
  const queryClient = useQueryClient();
  const isReceivable = kind === 'receivable';
  const isReadOnly = me.role === 'accountant';
  const canRecordPayment = isReceivable
    ? me.role === 'admin' || me.role === 'cashier' || me.role === 'seller'
    : me.role === 'admin' || me.role === 'cashier';
  const canReversePayment = me.role === 'admin';

  const tableState = useUrlTableState<ObligationSortKey>({
    defaultLimit: 25,
    defaultSortBy: 'dueDate',
    defaultSortDir: 'asc',
    allowedSortKeys: OBLIGATION_SORT_KEYS,
  });

  const rawTab = tableState.getParam('tab');
  const filterTab: FilterTab =
    rawTab === 'overdue' || rawTab === 'partial' || rawTab === 'settled' || rawTab === 'all'
      ? rawTab
      : 'open';
  const urlQuery = tableState.getParam('q');
  const { updateParams } = tableState;

  const [searchInput, setSearchInput] = useState(urlQuery);
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 300);
  const lastSyncedQueryRef = useRef(urlQuery);

  useEffect(() => {
    if (urlQuery !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = urlQuery;
      setSearchInput(urlQuery);
    }
  }, [urlQuery]);

  useEffect(() => {
    if (debouncedSearch !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = debouncedSearch;
      updateParams({ q: debouncedSearch || null }, true);
    }
  }, [debouncedSearch, updateParams]);

  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Payment & receipt dialog state
  const [payTarget, setPayTarget] = useState<ObligationListItem | null>(null);
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<PaymentReceipt | null>(null);
  const [receiptDialogOpen, setReceiptDialogOpen] = useState(false);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);

  // Reversal dialog state
  const [reverseTarget, setReverseTarget] = useState<ObligationPaymentSummary | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseIdempotencyKey, setReverseIdempotencyKey] = useState('');
  const [reverseError, setReverseError] = useState<string | null>(null);

  const obligationsQuery = useQuery({
    queryKey: [
      'obligations',
      kind,
      filterTab,
      urlQuery,
      tableState.page,
      tableState.limit,
      tableState.sortBy,
      tableState.sortDir,
    ],
    placeholderData: keepPreviousData,
    queryFn: () =>
      fetchObligations({
        kind,
        openOnly: filterTab === 'open' ? 'true' : undefined,
        status:
          filterTab === 'partial' ? 'partial' : filterTab === 'settled' ? 'settled' : undefined,
        overdueOnly: filterTab === 'overdue' ? 'true' : undefined,
        q: urlQuery || undefined,
        page: tableState.page,
        limit: tableState.limit,
        sortBy: tableState.sortBy,
        sortDir: tableState.sortDir,
      }),
  });

  const firstPage = obligationsQuery.data;
  const displayedItems = obligationsQuery.data?.items ?? [];
  const totalCount = obligationsQuery.data?.totalCount ?? 0;
  const hasFilters = Boolean(urlQuery || filterTab !== 'open');

  const openPayDialog = useCallback((item: ObligationListItem) => {
    setPayTarget(item);
    setFeedback(null);
  }, []);

  const handleViewReceipt = useCallback(async (receiptId: string) => {
    setLoadingReceiptId(receiptId);
    try {
      const receipt = await fetchPaymentReceipt(receiptId);
      setActiveReceipt(receipt);
      setReceiptDialogOpen(true);
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos cargar el recibo de pago.',
      });
    } finally {
      setLoadingReceiptId(null);
    }
  }, []);

  const reverseMutation = useMutation({
    mutationFn: async () => {
      if (!reverseTarget) throw new Error('No payment selected for reversal');
      return reversePaymentItem(
        reverseTarget.paymentId,
        reverseIdempotencyKey,
        reverseReason.trim() || undefined,
      );
    },
    onSuccess: async () => {
      const reversedReceiptId = reverseTarget?.receiptId ?? null;
      setReverseTarget(null);
      setReverseReason('');
      setReverseError(null);
      setFeedback({ tone: 'success', text: copy.reverseSuccess });
      if (reversedReceiptId && activeReceipt?.id === reversedReceiptId) {
        fetchPaymentReceipt(reversedReceiptId)
          .then(setActiveReceipt)
          .catch(() => {});
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.obligations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
        queryClient.invalidateQueries({ queryKey: queryKeys.cashSessions }),
        queryClient.invalidateQueries({ queryKey: queryKeys.accounts }),
        queryClient.invalidateQueries({ queryKey: queryKeys.ledger }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sales }),
        queryClient.invalidateQueries({ queryKey: queryKeys.purchases }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sellerToday }),
      ]);
    },
    onError: (err) => {
      setReverseError(err instanceof Error ? err.message : 'No pudimos revertir este abono.');
    },
  });

  const columns = useMemo<ColumnDef<ObligationListItem, unknown>[]>(
    () => [
      {
        id: 'counterpartyName',
        accessorKey: 'counterpartyName',
        meta: {
          label: isReceivable ? 'Cliente' : 'Proveedor',
          sortKey: 'counterpartyName',
          hideable: false,
          cellClassName: 'whitespace-normal',
        },
        header: isReceivable ? 'Cliente' : 'Proveedor',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-1.5">
              <div>
                <p className="text-sm font-bold text-slate-900">{item.counterpartyName}</p>
                {item.counterpartyDocument ? (
                  <p className="font-mono text-xs text-slate-600 tabular-nums">
                    {item.counterpartyDocument}
                  </p>
                ) : null}
              </div>

              {item.allocations.length > 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5">
                  <p className="mb-1.5 text-[10px] font-bold tracking-wide text-slate-600 uppercase">
                    {copy.allocationsTitle}
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    {item.allocations.map((alloc) => (
                      <li
                        key={alloc.id}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-x-1.5 text-slate-700">
                          <span className="font-semibold text-slate-900">{alloc.methodLabel}</span>
                          {alloc.receiptNumber ? (
                            <Badge variant="neutral" className="font-mono text-[10px]">
                              {alloc.receiptNumber}
                            </Badge>
                          ) : null}
                          <span>· {alloc.paymentDate}</span>
                          {alloc.status === 'reversed' ? (
                            <Badge variant="neutral">{PAYMENT_STATUS_LABELS.reversed}</Badge>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              alloc.status === 'reversed'
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900'
                            }`}
                          >
                            {formatMoney(item.currency, alloc.allocatedAmount)}
                          </span>
                          {alloc.receiptId ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                if (alloc.receiptId) {
                                  void handleViewReceipt(alloc.receiptId);
                                }
                              }}
                              disabled={loadingReceiptId === alloc.receiptId}
                              data-testid={`view-receipt-${alloc.receiptId}`}
                            >
                              <FileText className="h-3 w-3" aria-hidden="true" />
                              <span>{receiptCopy.viewReceiptButton}</span>
                            </Button>
                          ) : null}
                          {canReversePayment && alloc.status === 'settled' ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                setReverseTarget(alloc);
                                setReverseReason('');
                                setReverseError(null);
                                setReverseIdempotencyKey(createIdempotencyKey('rev'));
                              }}
                              data-testid="reverse-allocation-btn"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              <span>{copy.reverseAllocationButton}</span>
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'voucherNumber',
        accessorKey: 'voucherNumber',
        enableSorting: false,
        meta: { label: 'Comprobante' },
        header: 'Comprobante',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-1">
              <Link
                href={item.documentHref}
                className="font-mono text-sm font-semibold text-primary underline hover:text-primary/80 tabular-nums"
              >
                {item.voucherNumber}
              </Link>
              {item.totalInstallments > 1 ? (
                <div>
                  <Badge variant="neutral">
                    {copy.installmentOfPrefix} {item.installmentNumber}{' '}
                    {copy.installmentOfConnector} {item.totalInstallments}
                  </Badge>
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'dueDate',
        accessorKey: 'dueDate',
        meta: { label: 'Vencimiento', sortKey: 'dueDate' },
        header: 'Vencimiento',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-0.5">
              <div className="inline-flex items-center gap-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                <CalendarClock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>{item.dueDate}</span>
              </div>
              {item.isOverdue ? (
                <p className="text-xs font-semibold text-rose-800">
                  {copy.overdueDaysPrefix} {item.daysOverdue}{' '}
                  {item.daysOverdue === 1 ? copy.daysUnitSingular : copy.daysUnitPlural}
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
          const item = row.original;
          const statusVariant =
            item.status === 'settled'
              ? 'success'
              : item.isOverdue
                ? 'destructive'
                : item.status === 'partial'
                  ? 'warning'
                  : 'neutral';
          const statusLabel = item.isOverdue
            ? OBLIGATION_STATUS_LABELS.overdue
            : OBLIGATION_STATUS_LABELS[item.status];
          return <Badge variant={statusVariant}>{statusLabel}</Badge>;
        },
      },
      {
        id: 'remainingAmount',
        accessorKey: 'remainingAmount',
        meta: { label: 'Saldo', sortKey: 'remainingAmount', align: 'right', hideable: false },
        header: 'Saldo',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="text-right">
              <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                {formatMoney(item.currency, item.remainingAmount)}
              </p>
              <p className="font-mono text-xs text-slate-500 tabular-nums">
                {copy.paidAmountLabel}: {formatMoney(item.currency, item.paidAmount)}
              </p>
            </div>
          );
        },
      },
      {
        id: 'expectedAmount',
        accessorKey: 'expectedAmount',
        meta: { label: 'Total', sortKey: 'expectedAmount', align: 'right' },
        header: 'Total',
        cell: ({ row }) => (
          <span className="font-mono text-sm font-semibold text-slate-700 tabular-nums">
            {formatMoney(row.original.currency, row.original.expectedAmount)}
          </span>
        ),
      },
      {
        id: 'actions',
        enableSorting: false,
        meta: { label: 'Acciones', align: 'right', hideable: false },
        header: 'Acciones',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex flex-wrap justify-end gap-2">
              {canRecordPayment && item.status !== 'settled' ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => openPayDialog(item)}
                  data-testid="obligation-pay-btn"
                >
                  <span>{isReceivable ? copy.collectButton : copy.payButton}</span>
                </Button>
              ) : (
                <Link
                  href={item.documentHref}
                  className="inline-flex min-h-9 items-center rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted"
                >
                  {copy.viewDocumentButton}
                </Link>
              )}
            </div>
          );
        },
      },
    ],
    [
      canRecordPayment,
      canReversePayment,
      handleViewReceipt,
      isReceivable,
      loadingReceiptId,
      openPayDialog,
    ],
  );

  const filterButtons: Array<{ id: FilterTab; label: string }> = [
    { id: 'open', label: copy.filterPending },
    { id: 'overdue', label: copy.filterOverdue },
    { id: 'partial', label: copy.filterPartial },
    { id: 'settled', label: copy.filterSettled },
    { id: 'all', label: copy.filterAll },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            {isReceivable ? copy.receivablesTitle : copy.payablesTitle}
          </h1>
          <p className="mt-1 text-sm text-slate-700">
            {isReceivable ? copy.receivablesSubtitle : copy.payablesSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {firstPage ? (
            <div className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800">
              <Clock3 className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <span>
                {copy.asOfPrefix}{' '}
                <strong className="tabular-nums">{formatLimaHHMM(firstPage.asOf)}</strong>
              </span>
            </div>
          ) : null}

          <Button
            type="button"
            variant="outline"
            onClick={() => void obligationsQuery.refetch()}
            disabled={obligationsQuery.isFetching}
            className="min-h-11"
          >
            <RefreshCw
              className={`h-4 w-4 ${obligationsQuery.isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{copy.refreshButton}</span>
          </Button>

          {canRecordPayment ? (
            <Button
              type="button"
              data-testid="open-batch-payment-btn"
              onClick={() => {
                setFeedback(null);
                setBatchDialogOpen(true);
              }}
              className="min-h-11"
            >
              <Layers className="h-4 w-4" aria-hidden="true" />
              <span>
                {isReceivable
                  ? UI_COPY.batchPayment.openReceivableButton
                  : UI_COPY.batchPayment.openPayableButton}
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      {isReadOnly ? (
        <Alert tone="info">
          <Info className="h-4 w-4" aria-hidden="true" />
          <span>{copy.readOnlyBanner}</span>
        </Alert>
      ) : null}

      {!isReceivable && me.role === 'cashier' ? (
        <Alert tone="info">{copy.cashierBankPayableHint}</Alert>
      ) : null}

      {feedback ? (
        <Alert tone={feedback.tone === 'success' ? 'success' : 'error'}>{feedback.text}</Alert>
      ) : null}

      {/* Summary metrics */}
      {firstPage ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardContent className="flex items-center justify-between gap-4 p-4">
              <div>
                <p className="text-sm font-semibold text-slate-700">{copy.summaryPendingLabel}</p>
                <p className="text-xs font-medium text-slate-700">
                  {firstPage.summary.pendingCount}{' '}
                  {firstPage.summary.pendingCount === 1 ? 'cuota' : 'cuotas'}
                </p>
              </div>
              <p className="text-right text-2xl font-bold text-slate-900 tabular-nums">
                {formatMoney('PEN', firstPage.summary.pendingTotalPen)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="flex items-center justify-between gap-4 p-4">
              <div>
                <p className="text-sm font-semibold text-rose-800">{copy.summaryOverdueLabel}</p>
                <p className="text-xs font-medium text-slate-700">
                  {firstPage.summary.overdueCount}{' '}
                  {firstPage.summary.overdueCount === 1 ? 'cuota vencida' : 'cuotas vencidas'}
                </p>
              </div>
              <p className="text-right text-2xl font-bold text-rose-800 tabular-nums">
                {formatMoney('PEN', firstPage.summary.overdueTotalPen)}
              </p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {filterButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              data-testid={`obligations-filter-${btn.id}`}
              onClick={() =>
                tableState.updateParams({ tab: btn.id === 'open' ? null : btn.id }, true)
              }
              className={`min-h-11 cursor-pointer rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors ${
                filterTab === btn.id
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:max-w-xs">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-600"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={
              isReceivable ? copy.searchPlaceholderReceivables : copy.searchPlaceholderPayables
            }
            aria-label="Buscar"
            className="min-h-11 pl-9"
          />
        </div>
      </div>

      {/* Obligations table */}
      <DataTable
        tableId={`obligations-${kind}`}
        columns={columns}
        data={displayedItems}
        getRowId={(row) => row.id}
        getRowTestId={() => 'obligation-card'}
        manualPagination
        page={tableState.page}
        pageSize={tableState.limit}
        totalCount={totalCount}
        onPageChange={tableState.setPage}
        onPageSizeChange={tableState.setLimit}
        manualSorting
        sortBy={tableState.sortBy}
        sortDir={tableState.sortDir}
        onSortChange={tableState.setSort}
        isLoading={obligationsQuery.isPending}
        isFetching={obligationsQuery.isFetching}
        errorMessage={
          obligationsQuery.isError
            ? obligationsQuery.error instanceof Error
              ? obligationsQuery.error.message
              : 'No pudimos cargar esta lista.'
            : null
        }
        hasActiveFilters={hasFilters}
        onResetFilters={() => {
          setSearchInput('');
          tableState.clearAll();
        }}
        toolbarLeft={
          <span className="text-xs font-semibold text-slate-700 tabular-nums">
            {totalCount} {totalCount === 1 ? 'cuota' : 'cuotas'}
          </span>
        }
        emptyTitle={isReceivable ? copy.emptyReceivablesTitle : copy.emptyPayablesTitle}
        emptyDescription={
          isReceivable ? copy.emptyReceivablesDescription : copy.emptyPayablesDescription
        }
        labels={UI_COPY.dataTable}
        renderMobileCard={(item) => {
          const statusVariant =
            item.status === 'settled'
              ? 'success'
              : item.isOverdue
                ? 'destructive'
                : item.status === 'partial'
                  ? 'warning'
                  : 'neutral';
          const statusLabel = item.isOverdue
            ? OBLIGATION_STATUS_LABELS.overdue
            : OBLIGATION_STATUS_LABELS[item.status];

          return (
            <div className="space-y-3" data-testid="obligation-card">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-slate-900">
                    {item.counterpartyName}
                  </span>
                  {item.counterpartyDocument ? (
                    <span className="font-mono text-xs font-medium text-slate-700 tabular-nums">
                      {item.counterpartyDocument}
                    </span>
                  ) : null}
                  <Badge variant={statusVariant}>{statusLabel}</Badge>
                  {item.totalInstallments > 1 ? (
                    <Badge variant="neutral">
                      {copy.installmentOfPrefix} {item.installmentNumber}{' '}
                      {copy.installmentOfConnector} {item.totalInstallments}
                    </Badge>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <Link
                    href={item.documentHref}
                    className="font-mono font-semibold text-primary underline hover:text-primary/80 tabular-nums"
                  >
                    {item.voucherNumber}
                  </Link>
                  <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                    <CalendarClock className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    <span>
                      {copy.dueDatePrefix} {item.dueDate}
                    </span>
                  </span>
                  {item.isOverdue ? (
                    <span className="font-semibold text-rose-800">
                      ({copy.overdueDaysPrefix} {item.daysOverdue}{' '}
                      {item.daysOverdue === 1 ? copy.daysUnitSingular : copy.daysUnitPlural})
                    </span>
                  ) : null}
                </div>

                <div className="flex items-baseline justify-between gap-3 pt-1">
                  <span className="text-xs font-medium text-slate-700">
                    {copy.expectedAmountLabel}: {formatMoney(item.currency, item.expectedAmount)}
                  </span>
                  <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatMoney(item.currency, item.remainingAmount)}
                  </span>
                </div>
              </div>

              {item.allocations.length > 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="mb-2 text-xs font-bold tracking-wide text-slate-700 uppercase">
                    {copy.allocationsTitle}
                  </p>
                  <ul className="space-y-2 text-xs">
                    {item.allocations.map((alloc) => (
                      <li
                        key={alloc.id}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-x-1.5 text-slate-800">
                          <span className="font-semibold">{alloc.methodLabel}</span>
                          {alloc.receiptNumber ? (
                            <Badge variant="neutral" className="font-mono">
                              {alloc.receiptNumber}
                            </Badge>
                          ) : null}
                          <span>· {alloc.paymentDate}</span>
                          {alloc.status === 'reversed' ? (
                            <Badge variant="neutral">{PAYMENT_STATUS_LABELS.reversed}</Badge>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-mono font-bold tabular-nums ${
                              alloc.status === 'reversed'
                                ? 'text-slate-500 line-through'
                                : 'text-slate-900'
                            }`}
                          >
                            {formatMoney(item.currency, alloc.allocatedAmount)}
                          </span>
                          {alloc.receiptId ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                if (alloc.receiptId) {
                                  void handleViewReceipt(alloc.receiptId);
                                }
                              }}
                              disabled={loadingReceiptId === alloc.receiptId}
                              className="min-h-11 px-3 text-xs"
                              data-testid={`view-receipt-${alloc.receiptId}`}
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{receiptCopy.viewReceiptButton}</span>
                            </Button>
                          ) : null}
                          {canReversePayment && alloc.status === 'settled' ? (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => {
                                setReverseTarget(alloc);
                                setReverseReason('');
                                setReverseError(null);
                                setReverseIdempotencyKey(createIdempotencyKey('rev'));
                              }}
                              className="min-h-11 px-3 text-xs"
                              data-testid="reverse-allocation-btn"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{copy.reverseAllocationButton}</span>
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Link
                  href={item.documentHref}
                  className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
                >
                  {copy.viewDocumentButton}
                </Link>

                {canRecordPayment && item.status !== 'settled' ? (
                  <Button
                    type="button"
                    onClick={() => openPayDialog(item)}
                    className="min-h-11"
                    data-testid="obligation-pay-btn"
                  >
                    <span>{isReceivable ? copy.collectButton : copy.payButton}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          );
        }}
      />

      {payTarget ? (
        <RecordPaymentDialog
          open={payTarget !== null}
          onOpenChange={(open) => {
            if (!open) setPayTarget(null);
          }}
          mode={isReceivable ? 'obligation_receivable' : 'obligation_payable'}
          documentId={payTarget.id}
          documentLabel={`${payTarget.counterpartyName} · ${payTarget.voucherNumber}`}
          issueDate={payTarget.issueDate}
          currency={payTarget.currency}
          maxAmount={payTarget.remainingAmount}
          documentTotal={payTarget.documentTotal}
          obligations={[
            {
              id: payTarget.id,
              installmentNumber: payTarget.installmentNumber,
              dueDate: payTarget.dueDate,
              remainingAmount: payTarget.remainingAmount,
            },
          ]}
          me={me}
          onSuccess={async (receipt) => {
            setPayTarget(null);
            setFeedback({
              tone: 'success',
              text: isReceivable ? copy.dialogCollectSuccess : copy.dialogPaySuccess,
            });
            setActiveReceipt(receipt);
            setReceiptDialogOpen(true);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: queryKeys.obligations }),
              queryClient.invalidateQueries({ queryKey: queryKeys.payments }),
              queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
              queryClient.invalidateQueries({ queryKey: queryKeys.cashSessions }),
              queryClient.invalidateQueries({ queryKey: queryKeys.accounts }),
              queryClient.invalidateQueries({ queryKey: queryKeys.ledger }),
              queryClient.invalidateQueries({ queryKey: queryKeys.sales }),
              queryClient.invalidateQueries({ queryKey: queryKeys.purchases }),
              queryClient.invalidateQueries({ queryKey: queryKeys.sellerToday }),
            ]);
          }}
        />
      ) : null}

      <BatchPaymentDialog
        open={batchDialogOpen}
        onOpenChange={setBatchDialogOpen}
        kind={kind}
        me={me}
        onSuccess={async (receipt) => {
          setFeedback({
            tone: 'success',
            text: isReceivable
              ? UI_COPY.batchPayment.receivableSuccess
              : UI_COPY.batchPayment.payableSuccess,
          });
          setActiveReceipt(receipt);
          setReceiptDialogOpen(true);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.obligations }),
            queryClient.invalidateQueries({ queryKey: queryKeys.payments }),
            queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
            queryClient.invalidateQueries({ queryKey: queryKeys.cashSessions }),
            queryClient.invalidateQueries({ queryKey: queryKeys.accounts }),
            queryClient.invalidateQueries({ queryKey: queryKeys.ledger }),
            queryClient.invalidateQueries({ queryKey: queryKeys.sales }),
            queryClient.invalidateQueries({ queryKey: queryKeys.purchases }),
            queryClient.invalidateQueries({ queryKey: queryKeys.sellerToday }),
          ]);
        }}
      />

      <PaymentReceiptDialog
        receipt={activeReceipt}
        open={receiptDialogOpen}
        onOpenChange={setReceiptDialogOpen}
      />

      {/* Admin reversal confirmation dialog */}
      <Dialog
        open={reverseTarget !== null}
        onOpenChange={(open) => !open && setReverseTarget(null)}
      >
        <DialogContent className="bg-card sm:max-w-md">
          {reverseTarget ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                reverseMutation.mutate();
              }}
              className="space-y-4"
            >
              <DialogHeader>
                <DialogTitle>{copy.reverseDialogTitle}</DialogTitle>
                <DialogDescription>{copy.reverseDialogDescription}</DialogDescription>
              </DialogHeader>

              {reverseError ? <Alert tone="error">{reverseError}</Alert> : null}

              {Money.fromString(reverseTarget.paymentAmount).gt(
                Money.fromString(reverseTarget.allocatedAmount),
              ) ? (
                <Alert tone="warning" data-testid="reverse-multi-voucher-warning">
                  {UI_COPY.batchPayment.reverseMultiVoucherWarning}
                </Alert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="reverse-allocation-reason">{copy.reverseReasonLabel}</Label>
                <Input
                  id="reverse-allocation-reason"
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder={copy.reverseReasonPlaceholder}
                />
              </div>

              <DialogFooter className="gap-2 sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setReverseTarget(null)}
                  className="min-h-11"
                >
                  {UI_COPY.credit.cancelButton}
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={reverseMutation.isPending}
                  className="min-h-11"
                >
                  {reverseMutation.isPending ? copy.reversingButton : copy.confirmReverseButton}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
