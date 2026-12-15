'use client';

import { OBLIGATION_STATUS_LABELS, PAYMENT_STATUS_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Money } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@gestion-comercial/ui-web';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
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
import { useMemo, useState } from 'react';
import {
  fetchObligations,
  fetchPaymentReceipt,
  type MeResponse,
  type ObligationListItem,
  type ObligationPaymentSummary,
  type PaymentReceipt,
  reversePaymentItem,
} from '../../lib/api';
import { BatchPaymentDialog } from '../payments/batch-payment-dialog';
import { PaymentReceiptDialog } from '../payments/payment-receipt-dialog';
import { RecordPaymentDialog } from '../payments/record-payment-dialog';

type FilterTab = 'open' | 'overdue' | 'partial' | 'settled' | 'all';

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

  const [filterTab, setFilterTab] = useState<FilterTab>('open');
  const [searchInput, setSearchInput] = useState('');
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

  const obligationsQuery = useInfiniteQuery({
    queryKey: ['obligations', kind, filterTab, searchInput.trim()],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchObligations({
        kind,
        status:
          filterTab === 'partial' ? 'partial' : filterTab === 'settled' ? 'settled' : undefined,
        overdueOnly: filterTab === 'overdue' ? true : undefined,
        q: searchInput.trim() || undefined,
        cursor: pageParam,
        limit: 25,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const firstPage = obligationsQuery.data?.pages[0];
  const allLoadedItems = obligationsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const displayedItems = useMemo(() => {
    if (filterTab === 'open') {
      return allLoadedItems.filter((item) => item.status !== 'settled');
    }
    return allLoadedItems;
  }, [allLoadedItems, filterTab]);

  function openPayDialog(item: ObligationListItem) {
    setPayTarget(item);
    setFeedback(null);
  }

  async function handleViewReceipt(receiptId: string) {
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
  }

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
        queryClient.invalidateQueries({ queryKey: ['obligations'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
      ]);
    },
    onError: (err) => {
      setReverseError(err instanceof Error ? err.message : 'No pudimos revertir este abono.');
    },
  });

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
              onClick={() => setFilterTab(btn.id)}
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

      {/* Obligations list */}
      {obligationsQuery.isPending ? (
        <Card>
          <CardContent className="p-6 text-sm text-slate-700">Cargando cuotas...</CardContent>
        </Card>
      ) : obligationsQuery.isError ? (
        <Alert tone="error">
          {obligationsQuery.error instanceof Error
            ? obligationsQuery.error.message
            : 'No pudimos cargar esta lista.'}
        </Alert>
      ) : displayedItems.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-center">
            <p className="text-base font-semibold text-slate-900">
              {isReceivable ? copy.emptyReceivablesTitle : copy.emptyPayablesTitle}
            </p>
            <p className="mt-1 text-sm text-slate-700">
              {isReceivable ? copy.emptyReceivablesDescription : copy.emptyPayablesDescription}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {displayedItems.map((item) => {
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
              <Card key={item.id} data-testid="obligation-card">
                <CardContent className="space-y-4 p-4 sm:p-5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-bold text-slate-900">
                          {item.counterpartyName}
                        </span>
                        {item.counterpartyDocument ? (
                          <span className="text-xs font-medium text-slate-700">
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

                      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700">
                        <Link
                          href={item.documentHref}
                          className="font-semibold text-primary underline hover:text-primary/80"
                        >
                          {item.voucherNumber}
                        </Link>
                        <span className="inline-flex items-center gap-1 font-medium">
                          <CalendarClock className="h-4 w-4 text-slate-600" aria-hidden="true" />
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
                    </div>

                    <div className="flex flex-col items-stretch gap-2 sm:items-end">
                      <div className="flex items-baseline justify-between gap-4 sm:justify-end">
                        <span className="text-xs font-medium text-slate-700">
                          {copy.remainingAmountLabel}
                        </span>
                        <span className="text-right text-xl font-bold text-slate-900 tabular-nums">
                          {formatMoney(item.currency, item.remainingAmount)}
                        </span>
                      </div>
                      <p className="text-right text-xs font-medium text-slate-700 tabular-nums">
                        {copy.expectedAmountLabel}:{' '}
                        {formatMoney(item.currency, item.expectedAmount)} · {copy.paidAmountLabel}:{' '}
                        {formatMoney(item.currency, item.paidAmount)}
                      </p>
                    </div>
                  </div>

                  {item.allocations.length > 0 ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <p className="mb-2 text-xs font-bold tracking-wide text-slate-700 uppercase">
                        {copy.allocationsTitle}
                      </p>
                      <ul className="space-y-2 text-sm">
                        {item.allocations.map((alloc) => (
                          <li
                            key={alloc.id}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0 space-x-2 text-slate-800">
                              <span className="font-semibold">{alloc.methodLabel}</span>
                              {alloc.receiptNumber ? (
                                <Badge variant="neutral" className="font-mono">
                                  {alloc.receiptNumber}
                                </Badge>
                              ) : null}
                              <span>· {alloc.accountName}</span>
                              {alloc.referenceNumber ? (
                                <span className="text-slate-700">
                                  · Op. {alloc.referenceNumber}
                                </span>
                              ) : null}
                              <span className="text-slate-700">
                                · {alloc.paymentDate} · {alloc.createdByName}
                              </span>
                              {alloc.status === 'reversed' ? (
                                <Badge variant="neutral">{PAYMENT_STATUS_LABELS.reversed}</Badge>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-bold tabular-nums ${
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
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {obligationsQuery.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => void obligationsQuery.fetchNextPage()}
            disabled={obligationsQuery.isFetchingNextPage}
            className="min-h-11"
          >
            {copy.loadMoreButton}
          </Button>
        </div>
      ) : null}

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
              queryClient.invalidateQueries({ queryKey: ['obligations'] }),
              queryClient.invalidateQueries({ queryKey: ['payments'] }),
              queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
              queryClient.invalidateQueries({ queryKey: ['accounts'] }),
              queryClient.invalidateQueries({ queryKey: ['ledger'] }),
              queryClient.invalidateQueries({ queryKey: ['sales'] }),
              queryClient.invalidateQueries({ queryKey: ['purchases'] }),
              queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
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
            queryClient.invalidateQueries({ queryKey: ['obligations'] }),
            queryClient.invalidateQueries({ queryKey: ['payments'] }),
            queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
            queryClient.invalidateQueries({ queryKey: ['accounts'] }),
            queryClient.invalidateQueries({ queryKey: ['ledger'] }),
            queryClient.invalidateQueries({ queryKey: ['sales'] }),
            queryClient.invalidateQueries({ queryKey: ['purchases'] }),
            queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
            queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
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
