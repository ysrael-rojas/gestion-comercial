'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  calculateCashDifference,
  calculateDenominationTotal,
  createEmptyDenominationCounts,
  type DenominationCounts,
  Money,
} from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Separator,
} from '@gestion-comercial/ui-web';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  closeCashSessionItem,
  fetchCashSessions,
  fetchCurrentCashSession,
  type MeResponse,
  openCashSessionItem,
} from '../../lib/api';
import { currencySymbol, formatLimaDateTime } from '../../lib/format';
import { createIdempotencyKey } from '../../lib/idempotency';
import { queryKeys } from '../../lib/query-keys';
import { type CashHistorySortKey, CashSessionsHistoryTable } from './cash-sessions-history-table';
import { CloseCashSessionPanel } from './close-cash-session-panel';
import { OpenCashSessionCard } from './open-cash-session-card';

export function CashSessionView({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const canOperate = me.role === 'admin' || me.role === 'cashier';
  const readOnly = me.role === 'accountant';
  const firstBillInputRef = useRef<HTMLInputElement | null>(null);

  const currentQuery = useQuery({
    queryKey: [...queryKeys.cashSessions, 'current'],
    queryFn: () => fetchCurrentCashSession(),
  });

  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState(10);
  const [historySortBy, setHistorySortBy] = useState<CashHistorySortKey>('openedAt');
  const [historySortDir, setHistorySortDir] = useState<'asc' | 'desc'>('desc');
  const [activeTab, setActiveTab] = useState<'current' | 'history'>('current');
  const [showCounting, setShowCounting] = useState(false);

  const historyQuery = useQuery({
    queryKey: [
      ...queryKeys.cashSessions,
      'history',
      historyPage,
      historyPageSize,
      historySortBy,
      historySortDir,
    ],
    placeholderData: keepPreviousData,
    enabled: activeTab === 'history',
    queryFn: () =>
      fetchCashSessions({
        limit: historyPageSize,
        page: historyPage,
        sortBy: historySortBy,
        sortDir: historySortDir,
      }),
  });

  const [selectedCashBoxId, setSelectedCashBoxId] = useState('');
  const [openingAmount, setOpeningAmount] = useState('0.00');
  const [openKey, setOpenKey] = useState(() => createIdempotencyKey('cash-open'));
  const [openFeedback, setOpenFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [alreadyOpenNotice, setAlreadyOpenNotice] = useState(false);

  const [counts, setCounts] = useState<DenominationCounts>(() => createEmptyDenominationCounts());
  const [registerAdjustment, setRegisterAdjustment] = useState(false);
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [closingNote, setClosingNote] = useState('');
  const [closeKey, setCloseKey] = useState(() => createIdempotencyKey('cash-close'));
  const [closeFeedback, setCloseFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
    isRecoverableNetwork?: boolean;
  } | null>(null);

  const activeCashBoxes = useMemo(
    () => (currentQuery.data?.cashBoxes ?? []).filter((box) => box.isActive),
    [currentQuery.data?.cashBoxes],
  );

  useEffect(() => {
    if (activeCashBoxes.length > 0 && !selectedCashBoxId) {
      const firstBox = activeCashBoxes[0];
      if (firstBox) {
        setSelectedCashBoxId(firstBox.id);
      }
    }
  }, [activeCashBoxes, selectedCashBoxId]);

  const invalidateCashRelated = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.cashSessions }),
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
      queryClient.invalidateQueries({ queryKey: queryKeys.accounts }),
      queryClient.invalidateQueries({ queryKey: queryKeys.ledger }),
    ]);
  }, [queryClient]);

  const resetCloseForm = useCallback(() => {
    setShowCounting(false);
    setCounts(createEmptyDenominationCounts());
    setRegisterAdjustment(false);
    setAdjustmentReason('');
    setClosingNote('');
  }, []);

  const openMutation = useMutation({
    mutationFn: () =>
      openCashSessionItem(openKey, {
        accountId: selectedCashBoxId,
        openingAmount: openingAmount.trim() || '0.00',
      }),
    onSuccess: async () => {
      setOpenFeedback({ tone: 'success', text: UI_COPY.cash.openSuccess });
      setCloseFeedback(null);
      setAlreadyOpenNotice(false);
      setActiveTab('current');
      setOpenKey(createIdempotencyKey('cash-open'));
      resetCloseForm();
      await invalidateCashRelated();
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setOpenFeedback(null);
        setAlreadyOpenNotice(true);
        setOpenKey(createIdempotencyKey('cash-open'));
        await queryClient.invalidateQueries({ queryKey: queryKeys.cashSessions });
        return;
      }
      if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
        // Conservamos openKey para permitir reintento seguro
        setOpenFeedback({ tone: 'error', text: UI_COPY.cash.openNetworkError });
        return;
      }
      setOpenKey(createIdempotencyKey('cash-open'));
      setOpenFeedback({
        tone: 'error',
        text: error instanceof Error ? error.message : 'No pudimos abrir la caja.',
      });
    },
  });

  const closeMutation = useMutation({
    mutationFn: (sessionId: string) =>
      closeCashSessionItem(sessionId, closeKey, {
        denominationCounts: counts,
        registerAdjustment,
        adjustmentReason: registerAdjustment ? adjustmentReason.trim() : null,
        closingNote: closingNote.trim() || null,
      }),
    onSuccess: async (result) => {
      const symbol = currencySymbol(result.session.currency);
      setCloseFeedback({
        tone: 'success',
        text: `${UI_COPY.cash.closeSuccessPrefix} ${symbol} ${result.session.countedAmount ?? '0.00'}.`,
      });
      setOpenFeedback(null);
      setAlreadyOpenNotice(false);
      setCloseKey(createIdempotencyKey('cash-close'));
      resetCloseForm();
      await invalidateCashRelated();
    },
    onError: (error) => {
      if (error instanceof ApiError && (error.status === 0 || error.status >= 500)) {
        // Conservamos closeKey y conteo para reintento sin doble cierre
        setCloseFeedback({
          tone: 'error',
          text: UI_COPY.cash.closeNetworkError,
          isRecoverableNetwork: true,
        });
        return;
      }
      setCloseFeedback({
        tone: 'error',
        text: error instanceof Error ? error.message : 'No pudimos cerrar la caja.',
      });
    },
  });

  function handleOpenSubmit(event: React.FormEvent) {
    event.preventDefault();
    setOpenFeedback(null);
    if (!selectedCashBoxId) {
      setOpenFeedback({ tone: 'error', text: 'Selecciona una caja antes de abrir.' });
      return;
    }
    openMutation.mutate();
  }

  function handleCloseSubmit(event: React.FormEvent) {
    event.preventDefault();
    const session = currentQuery.data?.session;
    if (!session) return;

    setCloseFeedback(null);
    if (registerAdjustment && adjustmentReason.trim().length < 3) {
      setCloseFeedback({
        tone: 'error',
        text: 'Indica el motivo de la diferencia (mínimo 3 caracteres).',
      });
      return;
    }
    closeMutation.mutate(session.id);
  }

  useEffect(() => {
    if (showCounting) {
      firstBillInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      firstBillInputRef.current?.focus();
    }
  }, [showCounting]);

  const current = currentQuery.data;
  const openSession = current?.session ?? null;
  const breakdown = current?.breakdown ?? null;
  const canApproveAdjustment = current?.canApproveAdjustment ?? false;

  const countedTotals = useMemo(() => calculateDenominationTotal(counts), [counts]);
  const diffResult = useMemo(
    () =>
      openSession && breakdown
        ? calculateCashDifference(Money.fromString(breakdown.expectedAmount), countedTotals.total)
        : null,
    [breakdown, countedTotals.total, openSession],
  );

  const sessionSymbol = openSession ? currencySymbol(openSession.currency) : 'S/';

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
            <Wallet className="h-5 w-5" aria-hidden="true" />
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {UI_COPY.cash.title}
          </h1>
        </div>
        <p className="text-sm text-muted-foreground">{UI_COPY.cash.subtitle}</p>
      </header>

      {readOnly ? <Alert tone="info">{UI_COPY.cash.readOnlyBanner}</Alert> : null}

      {closeFeedback ? (
        <Alert tone={closeFeedback.tone}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{closeFeedback.text}</span>
            {closeFeedback.isRecoverableNetwork && openSession ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => closeMutation.mutate(openSession.id)}
                disabled={closeMutation.isPending}
                className="min-h-11"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Reintentar cierre</span>
              </Button>
            ) : null}
          </div>
        </Alert>
      ) : null}

      {openFeedback ? <Alert tone={openFeedback.tone}>{openFeedback.text}</Alert> : null}

      <div
        role="tablist"
        aria-label="Secciones de caja"
        className="flex flex-wrap gap-2 border-b border-border pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'current'}
          data-testid="cash-tab-current"
          onClick={() => setActiveTab('current')}
          className={`min-h-11 cursor-pointer rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
            activeTab === 'current'
              ? 'border-primary bg-primary text-primary-foreground shadow-xs'
              : 'border-border bg-card text-foreground hover:bg-muted'
          }`}
        >
          {UI_COPY.cash.tabCurrentLabel}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          data-testid="cash-tab-history"
          onClick={() => setActiveTab('history')}
          className={`min-h-11 cursor-pointer rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
            activeTab === 'history'
              ? 'border-primary bg-primary text-primary-foreground shadow-xs'
              : 'border-border bg-card text-foreground hover:bg-muted'
          }`}
        >
          {UI_COPY.cash.tabHistoryLabel}
        </button>
      </div>

      {activeTab === 'current' ? (
        currentQuery.isLoading ? (
          <Card aria-busy="true">
            <CardContent className="space-y-3 py-6">
              <div className="h-6 w-48 animate-pulse rounded bg-muted" />
              <div className="h-20 animate-pulse rounded bg-muted" />
            </CardContent>
          </Card>
        ) : currentQuery.error ? (
          <Card>
            <CardContent className="space-y-3 py-6">
              <Alert tone="error">No pudimos cargar el estado actual de la caja.</Alert>
              <Button variant="outline" onClick={() => currentQuery.refetch()} className="min-h-11">
                Reintentar
              </Button>
            </CardContent>
          </Card>
        ) : openSession && breakdown ? (
          <div className="space-y-6">
            {alreadyOpenNotice ? <Alert tone="info">{UI_COPY.cash.alreadyOpenBanner}</Alert> : null}

            <Card data-testid="open-cash-session-card">
              <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="success">{UI_COPY.cash.openSessionBadge}</Badge>
                    <CardTitle className="text-xl">{openSession.accountName}</CardTitle>
                  </div>
                  <CardDescription>
                    {UI_COPY.cash.openedAtPrefix} {formatLimaDateTime(openSession.openedAt)}{' '}
                    {UI_COPY.cash.openedByPrefix} {openSession.openedByName}
                  </CardDescription>
                </div>

                {canOperate ? (
                  <Button
                    type="button"
                    variant={showCounting ? 'outline' : 'default'}
                    data-testid="continue-open-cash-button"
                    aria-expanded={showCounting}
                    onClick={() => setShowCounting((prev) => !prev)}
                    className="min-h-11 w-full sm:w-auto"
                  >
                    {showCounting
                      ? UI_COPY.cash.hideCountingButton
                      : UI_COPY.cash.openCountingButton}
                  </Button>
                ) : null}
              </CardHeader>

              <Separator />

              <CardContent className="space-y-4 pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3.5">
                  <span className="text-base font-bold text-foreground">
                    {UI_COPY.cash.expectedTitle}
                  </span>
                  <span
                    data-testid="expected-amount-value"
                    className="font-mono text-2xl font-bold tracking-tight text-foreground tabular-nums"
                  >
                    {sessionSymbol} {breakdown.expectedAmount}
                  </span>
                </div>

                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                  <div className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2">
                    <dt className="text-muted-foreground">{UI_COPY.cash.breakdownOpeningLabel}</dt>
                    <dd className="font-mono font-semibold text-foreground tabular-nums">
                      {sessionSymbol} {breakdown.openingAmount}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2">
                    <dt className="text-muted-foreground">
                      {UI_COPY.cash.breakdownCashSalesLabel}
                    </dt>
                    <dd className="font-mono font-semibold text-emerald-800 tabular-nums">
                      + {sessionSymbol} {breakdown.cashSalesIn}
                    </dd>
                  </div>
                  {Money.fromString(breakdown.otherIn).isPositive() ? (
                    <div className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2">
                      <dt className="text-muted-foreground">
                        {UI_COPY.cash.breakdownOtherInLabel}
                      </dt>
                      <dd className="font-mono font-semibold text-emerald-800 tabular-nums">
                        + {sessionSymbol} {breakdown.otherIn}
                      </dd>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2">
                    <dt className="text-muted-foreground">{UI_COPY.cash.breakdownOutLabel}</dt>
                    <dd className="font-mono font-semibold text-foreground tabular-nums">
                      {Money.fromString(breakdown.totalOut).isPositive()
                        ? `${sessionSymbol} -${breakdown.totalOut}`
                        : `${sessionSymbol} 0.00`}
                    </dd>
                  </div>
                </dl>
              </CardContent>
            </Card>

            {canOperate && diffResult && showCounting ? (
              <CloseCashSessionPanel
                currency={openSession.currency}
                sessionSymbol={sessionSymbol}
                expectedAmount={breakdown.expectedAmount}
                counts={counts}
                countedTotal={countedTotals.total}
                diffResult={diffResult}
                registerAdjustment={registerAdjustment}
                onRegisterAdjustmentChange={setRegisterAdjustment}
                adjustmentReason={adjustmentReason}
                onAdjustmentReasonChange={setAdjustmentReason}
                closingNote={closingNote}
                onClosingNoteChange={setClosingNote}
                canApproveAdjustment={canApproveAdjustment}
                isPending={closeMutation.isPending}
                firstInputRef={firstBillInputRef}
                onCountsChange={(next) => {
                  setCounts(next);
                  const nextTotals = calculateDenominationTotal(next);
                  const nextDiff = calculateCashDifference(
                    Money.fromString(breakdown.expectedAmount),
                    nextTotals.total,
                  );
                  if (nextDiff.status === 'match') {
                    setRegisterAdjustment(false);
                  }
                }}
                onSubmit={handleCloseSubmit}
              />
            ) : null}
          </div>
        ) : activeCashBoxes.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>{UI_COPY.cash.missingCashBoxTitle}</CardTitle>
              <CardDescription>{UI_COPY.cash.missingCashBoxDescription}</CardDescription>
            </CardHeader>
            <CardContent>
              {me.role === 'admin' ? (
                <Link
                  href="/configuracion/cuentas"
                  data-testid="cash-missing-box-cta"
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {UI_COPY.cash.goToAccountsButton}
                </Link>
              ) : (
                <Alert tone="info">{UI_COPY.cash.askAdminCashBoxHint}</Alert>
              )}
            </CardContent>
          </Card>
        ) : canOperate ? (
          <OpenCashSessionCard
            cashBoxes={activeCashBoxes}
            selectedCashBoxId={selectedCashBoxId}
            onSelectCashBox={setSelectedCashBoxId}
            openingAmount={openingAmount}
            onOpeningAmountChange={setOpeningAmount}
            isPending={openMutation.isPending}
            onSubmit={handleOpenSubmit}
          />
        ) : (
          <Card>
            <CardContent className="py-6">
              <p className="text-sm text-muted-foreground">
                No hay una caja abierta en este momento.
              </p>
            </CardContent>
          </Card>
        )
      ) : (
        <CashSessionsHistoryTable
          items={historyQuery.data?.items ?? []}
          totalCount={historyQuery.data?.totalCount ?? 0}
          page={historyPage}
          pageSize={historyPageSize}
          sortBy={historySortBy}
          sortDir={historySortDir}
          isLoading={historyQuery.isLoading}
          isFetching={historyQuery.isFetching}
          errorMessage={historyQuery.error ? 'No pudimos cargar el historial de cierres.' : null}
          onPageChange={setHistoryPage}
          onPageSizeChange={(nextSize) => {
            setHistoryPageSize(nextSize);
            setHistoryPage(1);
          }}
          onSortChange={(nextKey, nextDir) => {
            setHistorySortBy(nextKey);
            setHistorySortDir(nextDir);
            setHistoryPage(1);
          }}
          onRetry={() => void historyQuery.refetch()}
        />
      )}
    </div>
  );
}
