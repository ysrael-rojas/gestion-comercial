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
  Input,
  Label,
  Select,
  Separator,
  Textarea,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info, Lock, RotateCcw, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type CashSession,
  closeCashSessionItem,
  fetchCashSessions,
  fetchCurrentCashSession,
  type MeResponse,
  openCashSessionItem,
} from '../../lib/api';
import { DenominationCounter } from './denomination-counter';

function createIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatLimaDateTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
  }).format(date);
}

function formatLimaTimeHHMM(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatSymbol(currency: 'PEN' | 'USD'): string {
  return currency === 'USD' ? 'US$' : 'S/';
}

export function CashSessionView({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const canOperate = me.role === 'admin' || me.role === 'cashier';
  const readOnly = me.role === 'accountant';
  const firstBillInputRef = useRef<HTMLInputElement | null>(null);

  const currentQuery = useQuery({
    queryKey: ['cash-sessions', 'current'],
    queryFn: () => fetchCurrentCashSession(),
  });

  const historyQuery = useQuery({
    queryKey: ['cash-sessions', 'history'],
    queryFn: () => fetchCashSessions({ limit: 10 }),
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

  const [extraHistory, setExtraHistory] = useState<CashSession[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const activeCashBoxes = (currentQuery.data?.cashBoxes ?? []).filter((box) => box.isActive);

  useEffect(() => {
    if (activeCashBoxes.length > 0 && !selectedCashBoxId) {
      const firstBox = activeCashBoxes[0];
      if (firstBox) {
        setSelectedCashBoxId(firstBox.id);
      }
    }
  }, [activeCashBoxes, selectedCashBoxId]);

  useEffect(() => {
    if (historyQuery.data) {
      setExtraHistory([]);
      setNextCursor(historyQuery.data.nextCursor);
    }
  }, [historyQuery.data]);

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
      setOpenKey(createIdempotencyKey('cash-open'));
      setCounts(createEmptyDenominationCounts());
      setRegisterAdjustment(false);
      setAdjustmentReason('');
      setClosingNote('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
      ]);
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setOpenFeedback(null);
        setAlreadyOpenNotice(true);
        setOpenKey(createIdempotencyKey('cash-open'));
        await queryClient.invalidateQueries({ queryKey: ['cash-sessions'] });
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
      const symbol = formatSymbol(result.session.currency);
      setCloseFeedback({
        tone: 'success',
        text: `${UI_COPY.cash.closeSuccessPrefix} ${symbol} ${result.session.countedAmount ?? '0.00'}.`,
      });
      setOpenFeedback(null);
      setAlreadyOpenNotice(false);
      setCloseKey(createIdempotencyKey('cash-close'));
      setCounts(createEmptyDenominationCounts());
      setRegisterAdjustment(false);
      setAdjustmentReason('');
      setClosingNote('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
      ]);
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

  async function handleLoadMoreHistory() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchCashSessions({ limit: 10, cursor: nextCursor });
      setExtraHistory((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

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

  function focusCountingSection() {
    firstBillInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    firstBillInputRef.current?.focus();
  }

  const historyItems = [...(historyQuery.data?.items ?? []), ...extraHistory];
  const current = currentQuery.data;
  const openSession = current?.session ?? null;
  const breakdown = current?.breakdown ?? null;
  const canApproveAdjustment = current?.canApproveAdjustment ?? false;

  const countedTotals = calculateDenominationTotal(counts);
  const diffResult =
    openSession && breakdown
      ? calculateCashDifference(Money.fromString(breakdown.expectedAmount), countedTotals.total)
      : null;

  const sessionSymbol = openSession ? formatSymbol(openSession.currency) : 'S/';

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

      {currentQuery.isLoading ? (
        <Card aria-busy="true">
          <CardContent className="py-6">
            <p className="text-sm text-muted-foreground">Cargando estado de caja...</p>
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
                  variant="outline"
                  data-testid="continue-open-cash-button"
                  onClick={focusCountingSection}
                  className="min-h-11 w-full sm:w-auto"
                >
                  {UI_COPY.cash.continueOpenButton}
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
                  <dt className="text-muted-foreground">{UI_COPY.cash.breakdownCashSalesLabel}</dt>
                  <dd className="font-mono font-semibold text-emerald-800 tabular-nums">
                    + {sessionSymbol} {breakdown.cashSalesIn}
                  </dd>
                </div>
                {Money.fromString(breakdown.otherIn).isPositive() ? (
                  <div className="flex items-center justify-between rounded-lg border border-border/70 px-3.5 py-2">
                    <dt className="text-muted-foreground">{UI_COPY.cash.breakdownOtherInLabel}</dt>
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

          {canOperate && diffResult ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-xl">{UI_COPY.cash.countingTitle}</CardTitle>
                <CardDescription>{UI_COPY.cash.countingSubtitle}</CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5">
                <form onSubmit={handleCloseSubmit} className="space-y-6">
                  <DenominationCounter
                    counts={counts}
                    currency={openSession.currency}
                    onChange={(next) => {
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
                    disabled={closeMutation.isPending}
                    firstInputRef={firstBillInputRef}
                  />

                  <div
                    role="status"
                    data-testid="cash-difference-banner"
                    className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3.5 ${
                      diffResult.status === 'match'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                        : 'border-amber-400 bg-amber-50 text-amber-950'
                    }`}
                  >
                    {diffResult.status === 'match' ? (
                      <CheckCircle2
                        className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertTriangle
                        className="mt-0.5 h-5 w-5 shrink-0 text-amber-800"
                        aria-hidden="true"
                      />
                    )}
                    <div className="space-y-0.5">
                      <p className="text-base font-bold">
                        {diffResult.status === 'match'
                          ? UI_COPY.cash.matchLabel
                          : diffResult.status === 'shortage'
                            ? `${UI_COPY.cash.shortagePrefix} ${sessionSymbol} ${diffResult.absoluteDifference.toFixed()}`
                            : `${UI_COPY.cash.surplusPrefix} ${sessionSymbol} ${diffResult.absoluteDifference.toFixed()}`}
                      </p>
                      <p className="text-xs font-medium opacity-90">
                        {UI_COPY.cash.expectedTitle}: {sessionSymbol} {breakdown.expectedAmount} ·{' '}
                        {UI_COPY.cash.countedTotalLabel}: {sessionSymbol}{' '}
                        {countedTotals.total.toFixed()}
                      </p>
                    </div>
                  </div>

                  {diffResult.status !== 'match' ? (
                    <fieldset className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                      <legend className="px-1 text-base font-bold text-foreground">
                        {UI_COPY.cash.differenceQuestion}
                      </legend>

                      <div className="space-y-2.5">
                        <label
                          htmlFor="diff-leave"
                          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5"
                        >
                          <input
                            id="diff-leave"
                            data-testid="difference-leave-radio"
                            type="radio"
                            name="differenceResolution"
                            checked={!registerAdjustment}
                            onChange={() => setRegisterAdjustment(false)}
                            className="h-4 w-4 accent-primary"
                          />
                          <span className="text-sm font-semibold text-foreground">
                            {UI_COPY.cash.leaveDifferenceOption}
                          </span>
                        </label>

                        <div className="space-y-2">
                          <label
                            htmlFor="diff-register"
                            className={`flex min-h-11 items-center gap-3 rounded-lg border px-3.5 py-2.5 ${
                              canApproveAdjustment
                                ? 'cursor-pointer border-border bg-card'
                                : 'cursor-not-allowed border-border/60 bg-muted/60 opacity-85'
                            }`}
                          >
                            <input
                              id="diff-register"
                              data-testid="difference-register-radio"
                              type="radio"
                              name="differenceResolution"
                              checked={registerAdjustment}
                              disabled={!canApproveAdjustment}
                              onChange={() => setRegisterAdjustment(true)}
                              className="h-4 w-4 accent-primary"
                            />
                            <span className="text-sm font-semibold text-foreground">
                              {diffResult.status === 'shortage'
                                ? UI_COPY.cash.registerShortageOption
                                : UI_COPY.cash.registerSurplusOption}
                            </span>
                          </label>

                          {!canApproveAdjustment ? (
                            <p
                              data-testid="cashier-adjustment-restriction"
                              className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
                            >
                              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>{UI_COPY.cash.cashierCannotApproveHint}</span>
                            </p>
                          ) : null}
                        </div>
                      </div>

                      {registerAdjustment && canApproveAdjustment ? (
                        <div className="space-y-1.5 pt-1">
                          <Label htmlFor="cash-adjustment-reason">
                            {UI_COPY.cash.adjustmentReasonLabel}
                          </Label>
                          <Textarea
                            id="cash-adjustment-reason"
                            data-testid="adjustment-reason-input"
                            value={adjustmentReason}
                            onChange={(e) => setAdjustmentReason(e.target.value)}
                            placeholder={UI_COPY.cash.adjustmentReasonPlaceholder}
                            rows={2}
                            required
                          />
                        </div>
                      ) : null}
                    </fieldset>
                  ) : null}

                  <div className="space-y-1.5">
                    <Label htmlFor="cash-closing-note">{UI_COPY.cash.closingNoteLabel}</Label>
                    <Input
                      id="cash-closing-note"
                      value={closingNote}
                      onChange={(e) => setClosingNote(e.target.value)}
                      placeholder={UI_COPY.cash.closingNotePlaceholder}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="submit"
                      data-testid="close-cash-submit-button"
                      disabled={closeMutation.isPending}
                      className="min-h-11 w-full text-base sm:w-auto"
                    >
                      <Lock className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {closeMutation.isPending
                          ? UI_COPY.cash.closingButton
                          : diffResult.status === 'match'
                            ? UI_COPY.cash.closeButton
                            : UI_COPY.cash.closeWithDifferenceButton}
                      </span>
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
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
        <Card data-testid="open-cash-form-card">
          <CardHeader>
            <CardTitle className="text-xl">{UI_COPY.cash.openCardTitle}</CardTitle>
            <CardDescription>{UI_COPY.cash.openCardSubtitle}</CardDescription>
          </CardHeader>
          <Separator />
          <CardContent className="pt-5">
            <form onSubmit={handleOpenSubmit} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="open-cash-box">{UI_COPY.cash.cashBoxLabel}</Label>
                <Select
                  id="open-cash-box"
                  value={selectedCashBoxId}
                  onChange={(e) => setSelectedCashBoxId(e.target.value)}
                  disabled={openMutation.isPending}
                >
                  {activeCashBoxes.map((box) => (
                    <option key={box.id} value={box.id}>
                      {box.name} ({box.currency})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="open-cash-amount">{UI_COPY.cash.openingAmountLabel}</Label>
                <Input
                  id="open-cash-amount"
                  data-testid="opening-amount-input"
                  type="text"
                  inputMode="decimal"
                  value={openingAmount}
                  onChange={(e) => setOpeningAmount(e.target.value)}
                  disabled={openMutation.isPending}
                  className="font-mono text-base font-semibold tabular-nums"
                  required
                />
              </div>

              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  data-testid="open-cash-submit-button"
                  disabled={openMutation.isPending}
                  className="min-h-11 w-full text-base sm:w-auto"
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {openMutation.isPending ? UI_COPY.cash.openingButton : UI_COPY.cash.openButton}
                  </span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="py-6">
            <p className="text-sm text-muted-foreground">
              No hay una caja abierta en este momento.
            </p>
          </CardContent>
        </Card>
      )}

      <Card data-testid="cash-sessions-history">
        <CardHeader>
          <CardTitle className="text-xl">{UI_COPY.cash.historyTitle}</CardTitle>
          <CardDescription>{UI_COPY.cash.historySubtitle}</CardDescription>
        </CardHeader>
        <Separator />
        <CardContent className="space-y-4 pt-5">
          {historyQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando historial de caja...</p>
          ) : historyQuery.error ? (
            <Alert tone="error">No pudimos cargar el historial de cierres.</Alert>
          ) : historyItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/40 px-4 py-8 text-center">
              <h3 className="text-base font-bold text-foreground">
                {UI_COPY.cash.historyEmptyTitle}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {UI_COPY.cash.historyEmptyDescription}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {historyItems.map((item) => {
                const symbol = formatSymbol(item.currency);
                const isClosed = item.status === 'closed';
                const diffMoney =
                  item.differenceAmount !== null ? Money.fromString(item.differenceAmount) : null;
                const diffLabel =
                  diffMoney === null
                    ? null
                    : diffMoney.isZero()
                      ? UI_COPY.cash.matchLabel
                      : diffMoney.isPositive()
                        ? `${UI_COPY.cash.surplusPrefix} ${symbol} ${diffMoney.abs().toFixed()}`
                        : `${UI_COPY.cash.shortagePrefix} ${symbol} ${diffMoney.abs().toFixed()}`;

                return (
                  <div
                    key={item.id}
                    data-testid={`cash-history-item-${item.id}`}
                    className="space-y-2 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={isClosed ? 'default' : 'success'}>
                          {isClosed
                            ? UI_COPY.cash.closedSessionBadge
                            : UI_COPY.cash.openSessionBadge}
                        </Badge>
                        <span className="text-base font-bold text-foreground">
                          {item.accountName}
                        </span>
                      </div>

                      {diffLabel ? (
                        <Badge
                          variant={diffMoney?.isZero() ? 'success' : 'warning'}
                          className="gap-1"
                        >
                          {diffMoney?.isZero() ? (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{diffLabel}</span>
                        </Badge>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        {UI_COPY.cash.openedAtPrefix} {formatLimaDateTime(item.openedAt)} ·{' '}
                        <strong className="text-foreground">{item.openedByName}</strong> ({symbol}{' '}
                        {item.openingAmount})
                      </span>
                      {item.closedAt ? (
                        <span>
                          {UI_COPY.cash.closedAtPrefix} {formatLimaTimeHHMM(item.closedAt)} ·{' '}
                          <strong className="text-foreground">{item.closedByName}</strong>
                        </span>
                      ) : null}
                    </div>

                    {isClosed ? (
                      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                        <span>
                          {UI_COPY.cash.expectedTitle}:{' '}
                          <strong className="font-mono tabular-nums">
                            {symbol} {item.expectedAmount}
                          </strong>
                        </span>
                        <span>
                          {UI_COPY.cash.countedTotalLabel}:{' '}
                          <strong className="font-mono tabular-nums">
                            {symbol} {item.countedAmount}
                          </strong>
                        </span>
                      </div>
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
                      <p className="text-xs font-medium text-amber-900">
                        {UI_COPY.cash.adjustmentLeftBadge}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {nextCursor ? (
            <div>
              <Button
                variant="outline"
                onClick={handleLoadMoreHistory}
                disabled={loadingMore}
                className="min-h-11"
              >
                {UI_COPY.cash.historyLoadMoreButton}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
