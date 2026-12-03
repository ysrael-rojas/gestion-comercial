'use client';

import { OBLIGATION_STATUS_LABELS, PAYMENT_STATUS_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  evaluateBankingLaw,
  getCompatibleAccountKinds,
  type LegalThresholdRuleInput,
  Money,
} from '@gestion-comercial/domain';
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
  Select,
} from '@gestion-comercial/ui-web';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  Clock3,
  Info,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ApiError,
  fetchAccounts,
  fetchObligations,
  fetchPaymentMethodsConfig,
  type MeResponse,
  type ObligationListItem,
  type ObligationPaymentSummary,
  payObligationItem,
  reversePaymentItem,
} from '../../lib/api';

type FilterTab = 'open' | 'overdue' | 'partial' | 'settled' | 'all';

interface DraftPaymentPart {
  key: string;
  method: string;
  amount: string;
  accountId: string;
  referenceNumber: string;
}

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
  const queryClient = useQueryClient();
  const isReceivable = kind === 'receivable';
  const isReadOnly = me.role === 'accountant';
  const canRecordPayment = isReceivable
    ? me.role === 'admin' || me.role === 'cashier' || me.role === 'seller'
    : me.role === 'admin' || me.role === 'cashier';
  const canReversePayment = me.role === 'admin';
  const canReadAccounts = me.role === 'admin' || me.role === 'cashier';

  const [filterTab, setFilterTab] = useState<FilterTab>('open');
  const [searchInput, setSearchInput] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Payment dialog state
  const [payTarget, setPayTarget] = useState<ObligationListItem | null>(null);
  const [payParts, setPayParts] = useState<DraftPaymentPart[]>([]);
  const [payNote, setPayNote] = useState('');
  const [payIdempotencyKey, setPayIdempotencyKey] = useState('');
  const [payValidationError, setPayValidationError] = useState<string | null>(null);
  const [payNetworkError, setPayNetworkError] = useState<string | null>(null);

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

  const methodsConfigQuery = useQuery({
    queryKey: ['config', 'payment-methods'],
    queryFn: fetchPaymentMethodsConfig,
    enabled: canRecordPayment,
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
    enabled: canRecordPayment && canReadAccounts,
  });

  const enabledMethods = useMemo(() => {
    const items = methodsConfigQuery.data?.items ?? [];
    return items
      .filter((item) => item.isEnabled && !item.isCreditDeferred)
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [methodsConfigQuery.data]);

  const thresholdsList = useMemo<LegalThresholdRuleInput[]>(() => {
    const t = methodsConfigQuery.data?.thresholds;
    if (!t) return [];
    const result: LegalThresholdRuleInput[] = [];
    for (const item of [t.bankingLawPen, t.bankingLawUsd, t.unidentifiedBoletaPen]) {
      if (item) {
        result.push({
          kind: item.kind,
          amount: item.amount,
          currency: item.currency,
          validFrom: item.validFrom,
          validTo: item.validTo,
          legalReference: item.legalReference,
        });
      }
    }
    return result;
  }, [methodsConfigQuery.data]);

  const firstPage = obligationsQuery.data?.pages[0];
  const allLoadedItems = obligationsQuery.data?.pages.flatMap((page) => page.items) ?? [];
  const displayedItems = useMemo(() => {
    if (filterTab === 'open') {
      return allLoadedItems.filter((item) => item.status !== 'settled');
    }
    return allLoadedItems;
  }, [allLoadedItems, filterTab]);

  const bankingCheck = useMemo(() => {
    if (!payTarget) {
      return {
        requiresBankingMethod: false,
        thresholdAmount: '2000.00',
        currency: 'PEN' as const,
      };
    }
    return evaluateBankingLaw({
      amount: payTarget.documentTotal,
      currency: payTarget.currency,
      thresholds: thresholdsList,
      issueDate: payTarget.issueDate,
    });
  }, [payTarget, thresholdsList]);

  function getCompatibleAccountsForMethod(method: string, currency: 'PEN' | 'USD') {
    const allowedKinds = getCompatibleAccountKinds(
      method as Parameters<typeof getCompatibleAccountKinds>[0],
    );
    const list = accountsQuery.data?.items ?? [];
    return list.filter((acc) => {
      if (!acc.isActive || acc.currency !== currency) return false;
      if (!isReceivable && me.role === 'cashier' && acc.kind !== 'cash_box') {
        return false;
      }
      return allowedKinds.length === 0 || allowedKinds.includes(acc.kind);
    });
  }

  function pickDefaultMethod(currency: 'PEN' | 'USD', requireBanking: boolean): string {
    const candidates = enabledMethods.filter((m) => {
      if (requireBanking && !m.isBankingLawCompliant) return false;
      if (!isReceivable && me.role === 'cashier' && !m.isCash) return false;
      if (canReadAccounts) {
        return getCompatibleAccountsForMethod(m.method, currency).length > 0;
      }
      return m.hasCompatibleAccount;
    });
    return (candidates[0] ?? enabledMethods[0])?.method ?? 'yape';
  }

  function openPayDialog(item: ObligationListItem) {
    const reqBanking = evaluateBankingLaw({
      amount: item.documentTotal,
      currency: item.currency,
      thresholds: thresholdsList,
      issueDate: item.issueDate,
    }).requiresBankingMethod;
    const defaultMethod = pickDefaultMethod(item.currency, reqBanking);
    const compatAccounts = canReadAccounts
      ? getCompatibleAccountsForMethod(defaultMethod, item.currency)
      : [];

    setPayTarget(item);
    setPayParts([
      {
        key: createIdempotencyKey('part'),
        method: defaultMethod,
        amount: item.remainingAmount,
        accountId: compatAccounts[0]?.id ?? '',
        referenceNumber: '',
      },
    ]);
    setPayNote('');
    setPayIdempotencyKey(createIdempotencyKey('obpay'));
    setPayValidationError(null);
    setPayNetworkError(null);
    setFeedback(null);
  }

  function handlePartMethodChange(index: number, nextMethod: string) {
    if (!payTarget) return;
    const compatAccounts = canReadAccounts
      ? getCompatibleAccountsForMethod(nextMethod, payTarget.currency)
      : [];
    setPayParts((prev) =>
      prev.map((part, idx) =>
        idx === index
          ? {
              ...part,
              method: nextMethod,
              accountId: compatAccounts[0]?.id ?? '',
              referenceNumber: '',
            }
          : part,
      ),
    );
    setPayValidationError(null);
  }

  function handleAddPart() {
    if (!payTarget) return;
    let allocated = Money.zero();
    for (const part of payParts) {
      try {
        const m = Money.fromString(part.amount.trim());
        if (m.isPositive()) {
          allocated = allocated.add(m);
        }
      } catch {
        // ignore unparseable draft
      }
    }
    const remaining = Money.fromString(payTarget.remainingAmount).sub(allocated);
    const defaultAmount = remaining.isPositive() ? remaining.toFixed() : '0.00';
    const nextMethod = pickDefaultMethod(payTarget.currency, bankingCheck.requiresBankingMethod);
    const compatAccounts = canReadAccounts
      ? getCompatibleAccountsForMethod(nextMethod, payTarget.currency)
      : [];

    setPayParts((prev) => [
      ...prev,
      {
        key: createIdempotencyKey('part'),
        method: nextMethod,
        amount: defaultAmount,
        accountId: compatAccounts[0]?.id ?? '',
        referenceNumber: '',
      },
    ]);
  }

  const payMutation = useMutation({
    mutationFn: async () => {
      if (!payTarget) throw new Error('No obligation selected');
      return payObligationItem(payTarget.id, payIdempotencyKey, {
        parts: payParts.map((part) => ({
          method: part.method as Parameters<typeof payObligationItem>[2]['parts'][number]['method'],
          amount: Money.fromString(part.amount.trim()).toFixed(),
          accountId: canReadAccounts && part.accountId ? part.accountId : undefined,
          referenceNumber: part.referenceNumber.trim() || null,
        })),
        note: payNote.trim() || null,
      });
    },
    onSuccess: async () => {
      setPayTarget(null);
      setPayValidationError(null);
      setPayNetworkError(null);
      setFeedback({
        tone: 'success',
        text: isReceivable ? copy.dialogCollectSuccess : copy.dialogPaySuccess,
      });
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
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setPayNetworkError(null);
        setPayValidationError(err.message);
      } else {
        setPayValidationError(null);
        setPayNetworkError(copy.dialogNetworkError);
      }
    },
  });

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
      setReverseTarget(null);
      setReverseReason('');
      setReverseError(null);
      setFeedback({ tone: 'success', text: copy.reverseSuccess });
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

  function handlePaySubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!payTarget) return;
    setPayValidationError(null);
    setPayNetworkError(null);

    let sum = Money.zero();
    for (let i = 0; i < payParts.length; i += 1) {
      const part = payParts[i];
      if (!part) continue;
      let partMoney: Money;
      try {
        partMoney = Money.fromString(part.amount.trim());
      } catch {
        setPayValidationError(`Ingresa un monto válido en el medio #${i + 1}.`);
        return;
      }
      if (!partMoney.isPositive()) {
        setPayValidationError(`El monto del medio #${i + 1} debe ser mayor a cero.`);
        return;
      }
      const methodCfg = enabledMethods.find((m) => m.method === part.method);
      if (methodCfg?.requiresReference && !part.referenceNumber.trim()) {
        setPayValidationError(`Ingresa el número de operación para ${methodCfg.effectiveLabel}.`);
        return;
      }
      if (bankingCheck.requiresBankingMethod && methodCfg && !methodCfg.isBankingLawCompliant) {
        setPayValidationError(
          `Como el comprobante llega o supera ${formatMoney(payTarget.currency, bankingCheck.thresholdAmount)}, usa banco, Yape, Plin o tarjeta.`,
        );
        return;
      }
      sum = sum.add(partMoney);
    }

    const remainingMoney = Money.fromString(payTarget.remainingAmount);
    if (sum.gt(remainingMoney)) {
      setPayValidationError(copy.dialogExceedsRemainingError);
      return;
    }

    payMutation.mutate();
  }

  const partsSum = useMemo(() => {
    let total = Money.zero();
    for (const part of payParts) {
      try {
        const m = Money.fromString(part.amount.trim());
        if (m.isPositive()) total = total.add(m);
      } catch {
        // ignore invalid draft
      }
    }
    return total.toFixed();
  }, [payParts]);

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

                            <div className="flex items-center gap-2">
                              <span
                                className={`font-bold tabular-nums ${
                                  alloc.status === 'reversed'
                                    ? 'text-slate-500 line-through'
                                    : 'text-slate-900'
                                }`}
                              >
                                {formatMoney(item.currency, alloc.allocatedAmount)}
                              </span>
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

      {/* Split / partial payment dialog */}
      <Dialog open={payTarget !== null} onOpenChange={(open) => !open && setPayTarget(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto bg-card sm:max-w-lg">
          {payTarget ? (
            <form onSubmit={handlePaySubmit} className="space-y-4">
              <DialogHeader>
                <DialogTitle>
                  {isReceivable ? copy.dialogCollectTitle : copy.dialogPayTitle}
                </DialogTitle>
                <DialogDescription>
                  {payTarget.counterpartyName} · {payTarget.voucherNumber} ·{' '}
                  {copy.dialogRemainingPrefix}{' '}
                  <strong className="font-mono text-foreground tabular-nums">
                    {formatMoney(payTarget.currency, payTarget.remainingAmount)}
                  </strong>
                </DialogDescription>
              </DialogHeader>

              {bankingCheck.requiresBankingMethod ? (
                <Alert tone="warning">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Documento desde{' '}
                    <strong className="font-mono">
                      {formatMoney(payTarget.currency, bankingCheck.thresholdAmount)}
                    </strong>
                    : todo abono debe usar banco, Yape, Plin o tarjeta.
                  </span>
                </Alert>
              ) : null}

              {payNetworkError ? (
                <Alert tone="error" data-testid="pay-obligation-network-error">
                  {payNetworkError}
                </Alert>
              ) : null}
              {payValidationError ? <Alert tone="error">{payValidationError}</Alert> : null}

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-slate-900">{copy.dialogPartsTitle}</p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleAddPart}
                    className="min-h-11 px-3 text-xs"
                    data-testid="add-payment-part-btn"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{copy.dialogAddPartButton}</span>
                  </Button>
                </div>

                {payParts.map((part, idx) => {
                  const availableMethodsForPart = enabledMethods.filter((m) => {
                    if (bankingCheck.requiresBankingMethod && !m.isBankingLawCompliant) {
                      return false;
                    }
                    if (!isReceivable && me.role === 'cashier' && !m.isCash) {
                      return false;
                    }
                    return true;
                  });
                  const methodCfg = enabledMethods.find((m) => m.method === part.method);
                  const compatAccounts = canReadAccounts
                    ? getCompatibleAccountsForMethod(part.method, payTarget.currency)
                    : [];

                  return (
                    <div
                      key={part.key}
                      className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
                      data-testid={`payment-part-row-${idx}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700 uppercase">
                          Medio #{idx + 1}
                        </span>
                        {payParts.length > 1 ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPayParts((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                            }
                            className="inline-flex min-h-11 items-center gap-1 rounded px-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{copy.dialogRemovePartButton}</span>
                          </button>
                        ) : null}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`part-method-${idx}`}>
                            {isReceivable ? copy.dialogMethodLabel : copy.dialogPayMethodLabel}
                          </Label>
                          <Select
                            id={`part-method-${idx}`}
                            value={part.method}
                            onChange={(e) => handlePartMethodChange(idx, e.target.value)}
                          >
                            {availableMethodsForPart.map((m) => (
                              <option key={m.method} value={m.method}>
                                {m.effectiveLabel}
                              </option>
                            ))}
                          </Select>
                        </div>

                        <div className="space-y-1">
                          <Label htmlFor={`part-amount-${idx}`}>
                            {copy.dialogAmountLabel} ({payTarget.currency === 'USD' ? 'US$' : 'S/'})
                          </Label>
                          <Input
                            id={`part-amount-${idx}`}
                            inputMode="decimal"
                            value={part.amount}
                            onChange={(e) =>
                              setPayParts((prev) =>
                                prev.map((row, itemIdx) =>
                                  itemIdx === idx ? { ...row, amount: e.target.value } : row,
                                ),
                              )
                            }
                            className="text-right font-mono tabular-nums"
                            required
                          />
                        </div>
                      </div>

                      {canReadAccounts && compatAccounts.length > 0 ? (
                        <div className="space-y-1">
                          <Label htmlFor={`part-account-${idx}`}>
                            {isReceivable ? 'Cuenta destino' : copy.dialogAccountLabel}
                          </Label>
                          <Select
                            id={`part-account-${idx}`}
                            value={part.accountId}
                            onChange={(e) =>
                              setPayParts((prev) =>
                                prev.map((row, itemIdx) =>
                                  itemIdx === idx ? { ...row, accountId: e.target.value } : row,
                                ),
                              )
                            }
                          >
                            {compatAccounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                      ) : null}

                      {methodCfg?.requiresReference ? (
                        <div className="space-y-1">
                          <Label htmlFor={`part-ref-${idx}`}>{copy.dialogReferenceLabel}</Label>
                          <Input
                            id={`part-ref-${idx}`}
                            value={part.referenceNumber}
                            onChange={(e) =>
                              setPayParts((prev) =>
                                prev.map((row, itemIdx) =>
                                  itemIdx === idx
                                    ? { ...row, referenceNumber: e.target.value }
                                    : row,
                                ),
                              )
                            }
                            placeholder={copy.dialogReferencePlaceholder}
                            required
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1">
                <Label htmlFor="obligation-pay-note">{copy.dialogNoteLabel}</Label>
                <Input
                  id="obligation-pay-note"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder={copy.dialogNotePlaceholder}
                />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                <span className="font-semibold text-slate-700">{copy.dialogPartsTotalLabel}</span>
                <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                  {formatMoney(payTarget.currency, partsSum)}
                </span>
              </div>

              <DialogFooter className="gap-2 sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPayTarget(null)}
                  className="min-h-11"
                >
                  {UI_COPY.credit.cancelButton}
                </Button>
                <Button type="submit" disabled={payMutation.isPending} className="min-h-11">
                  {payMutation.isPending
                    ? copy.dialogSubmittingButton
                    : isReceivable
                      ? copy.dialogConfirmCollectButton
                      : copy.dialogConfirmPayButton}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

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
