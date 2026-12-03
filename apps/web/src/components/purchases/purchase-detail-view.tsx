'use client';

import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  OUTGOING_PAYMENT_STATUS_LABELS,
  PURCHASE_PAYMENT_STATUS_LABELS,
  UI_COPY,
  VOUCHER_TYPE_LABELS,
} from '@gestion-comercial/copy';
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
  CardHeader,
  CardTitle,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Banknote, ChevronDown, ChevronUp, Plus, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  type AccountWithBalance,
  ApiError,
  fetchAccounts,
  fetchPaymentMethodsConfig,
  fetchPurchase,
  type MeResponse,
  type Payment,
  type PaymentMethodConfigItem,
  type Purchase,
  payPurchaseItem,
  reversePaymentItem,
  voidPurchaseItem,
} from '../../lib/api';
import { PaymentMethodIcon } from '../payments/payment-method-icon';

function formatMoneyDisplay(amount: string, currency: 'PEN' | 'USD'): string {
  const prefix = currency === 'USD' ? 'US$' : 'S/';
  const parsed = Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) {
    return `${prefix} ${amount}`;
  }
  return `${prefix} ${parsed.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatIgvPct(rate: string): string {
  const num = Number.parseFloat(rate);
  if (!Number.isFinite(num)) return rate;
  return `${(num * 100).toFixed(2).replace(/\.00$/, '')}%`;
}

function statusBadgeVariant(status: Purchase['status']): 'success' | 'destructive' | 'neutral' {
  if (status === 'confirmed') return 'success';
  if (status === 'voided') return 'destructive';
  return 'neutral';
}

function paymentStatusVariant(
  status: Purchase['paymentStatus'],
): 'success' | 'warning' | 'destructive' | 'neutral' {
  switch (status) {
    case 'paid':
      return 'success';
    case 'partial':
    case 'pending':
      return 'warning';
    case 'voided':
      return 'destructive';
    default:
      return 'neutral';
  }
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function PurchaseDetailView({ purchaseId, me }: { purchaseId: string; me: MeResponse }) {
  const copy = UI_COPY.purchases;
  const searchParams = useSearchParams();
  const justCreated = searchParams.get('created') === '1';
  const gapNotice = searchParams.get('gap');
  const queryClient = useQueryClient();

  const [showBreakdown, setShowBreakdown] = useState(false);
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethodConfigItem | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payIdempotencyKey, setPayIdempotencyKey] = useState(() => createIdempotencyKey());
  const [payError, setPayError] = useState<string | null>(null);

  const [reversingPayment, setReversingPayment] = useState<Payment | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseIdempotencyKey, setReverseIdempotencyKey] = useState(() => createIdempotencyKey());

  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const purchaseQuery = useQuery({
    queryKey: ['purchases', 'detail', purchaseId],
    queryFn: () => fetchPurchase(purchaseId),
  });

  const canPayRole = me.role === 'admin' || me.role === 'cashier';
  const methodsQuery = useQuery({
    queryKey: ['config', 'payment-methods'],
    queryFn: fetchPaymentMethodsConfig,
    enabled: canPayRole && purchaseQuery.data?.status === 'confirmed',
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
    enabled: canPayRole && purchaseQuery.data?.status === 'confirmed',
  });

  const purchase = purchaseQuery.data;

  const activeCurrencyAccounts = useMemo<AccountWithBalance[]>(() => {
    if (!purchase) return [];
    return (accountsQuery.data?.items ?? []).filter(
      (acc) => acc.isActive && acc.currency === purchase.currency,
    );
  }, [accountsQuery.data, purchase]);

  const compatibleAccountsForPay = useMemo<AccountWithBalance[]>(() => {
    if (!payMethod) return [];
    const allowedKinds = getCompatibleAccountKinds(payMethod.method);
    return activeCurrencyAccounts.filter((acc) => {
      if (me.role === 'cashier' && acc.kind !== 'cash_box') return false;
      return allowedKinds.includes(acc.kind);
    });
  }, [activeCurrencyAccounts, me.role, payMethod]);

  useEffect(() => {
    if (compatibleAccountsForPay.length === 0) {
      setPayAccountId('');
      return;
    }
    const stillValid = compatibleAccountsForPay.some((a) => a.id === payAccountId);
    if (!stillValid) {
      setPayAccountId(compatibleAccountsForPay[0]?.id ?? '');
    }
  }, [compatibleAccountsForPay, payAccountId]);

  const thresholdsList = useMemo<LegalThresholdRuleInput[]>(() => {
    const t = methodsQuery.data?.thresholds;
    if (!t) return [];
    return [t.bankingLawPen, t.bankingLawUsd, t.unidentifiedBoletaPen]
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .map((item) => ({
        kind: item.kind,
        amount: item.amount,
        currency: item.currency,
        validFrom: item.validFrom,
        validTo: item.validTo,
        legalReference: item.legalReference,
      }));
  }, [methodsQuery.data]);

  const bankingCheck = useMemo(() => {
    if (!purchase) return { requiresBankingMethod: false, thresholdAmount: '2000.00' };
    return evaluateBankingLaw({
      amount: purchase.total,
      currency: purchase.currency,
      thresholds: thresholdsList,
      issueDate: purchase.issueDate,
    });
  }, [purchase, thresholdsList]);

  const payMutation = useMutation({
    mutationFn: () => {
      if (!payMethod) {
        throw new Error('Selecciona una forma de pago.');
      }
      return payPurchaseItem(purchaseId, payIdempotencyKey, {
        method: payMethod.method,
        amount: payAmount.trim() || undefined,
        accountId: payAccountId || undefined,
        referenceNumber: payMethod.requiresReference ? payRef.trim() : null,
      });
    },
    onSuccess: async () => {
      setPayDialogOpen(false);
      setPayAmount('');
      setPayRef('');
      setPayError(null);
      setPayIdempotencyKey(createIdempotencyKey());
      setActionError(null);
      setActionMessage(copy.paySuccess);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchases', 'detail', purchaseId] }),
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setPayError(err.message);
      } else {
        setPayError(copy.payDialogNetworkError);
      }
    },
  });

  const reverseMutation = useMutation({
    mutationFn: (paymentId: string) =>
      reversePaymentItem(paymentId, reverseIdempotencyKey, reverseReason),
    onSuccess: async () => {
      setReversingPayment(null);
      setReverseReason('');
      setReverseIdempotencyKey(createIdempotencyKey());
      setActionError(null);
      setActionMessage(copy.reverseSuccess);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchases', 'detail', purchaseId] }),
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError(err.message);
      } else {
        setActionError('No pudimos revertir el pago.');
      }
    },
  });

  const voidMutation = useMutation({
    mutationFn: () => voidPurchaseItem(purchaseId, voidReason),
    onSuccess: async (res) => {
      queryClient.setQueryData(['purchases', 'detail', purchaseId], res.purchase);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
      ]);
      setVoidDialogOpen(false);
      setVoidReason('');
      setActionError(null);
      setActionMessage(copy.voidSuccess);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError(err.message);
      } else {
        setActionError('No pudimos anular la compra.');
      }
    },
  });

  if (purchaseQuery.isLoading) {
    return (
      <Card aria-busy="true">
        <div className="space-y-3 py-4">
          <div className="h-6 w-48 animate-pulse rounded bg-muted" />
          <div className="h-12 w-full animate-pulse rounded bg-muted" />
        </div>
      </Card>
    );
  }

  if (purchaseQuery.error || !purchase) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Alert tone="error">
          {purchaseQuery.error instanceof Error
            ? purchaseQuery.error.message
            : 'No pudimos cargar el detalle de esta compra.'}
        </Alert>
        <Link
          href="/compras"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.backToListButton}</span>
        </Link>
      </div>
    );
  }

  const remainingMoney = Money.fromString(purchase.remainingAmount);
  const canPayRemaining =
    canPayRole && purchase.status === 'confirmed' && remainingMoney.isPositive();
  const canVoid = me.role === 'admin' && purchase.status !== 'voided';
  const enabledPaymentMethods = (methodsQuery.data?.items ?? []).filter(
    (item) => item.isEnabled && !item.isCreditDeferred,
  );

  function openPayDialog() {
    setPayAmount(purchase?.remainingAmount ?? '');
    setPayRef('');
    setPayError(null);
    setPayIdempotencyKey(createIdempotencyKey());
    const validFirst = enabledPaymentMethods.find((m) => {
      if (bankingCheck.requiresBankingMethod && !m.isBankingLawCompliant) return false;
      const allowedKinds = getCompatibleAccountKinds(m.method);
      return activeCurrencyAccounts.some((acc) => {
        if (me.role === 'cashier' && acc.kind !== 'cash_box') return false;
        return allowedKinds.includes(acc.kind);
      });
    });
    setPayMethod(validFirst ?? null);
    setPayDialogOpen(true);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            data-testid="purchase-detail-heading"
            className="font-mono text-2xl font-bold tracking-tight text-foreground tabular-nums sm:text-3xl"
          >
            {purchase.voucherNumber}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {VOUCHER_TYPE_LABELS[purchase.voucherType]} ·{' '}
            <span className="font-mono tabular-nums">{purchase.issueDate}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/compras"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{copy.backToListButton}</span>
          </Link>

          {canPayRole ? (
            <Link
              href="/compras/nueva"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{copy.newButton}</span>
            </Link>
          ) : null}
        </div>
      </div>

      {justCreated && !actionMessage ? (
        <Alert tone="success">
          {purchase.payments.some((p) => p.status === 'settled')
            ? copy.createWithPaymentSuccess
            : copy.createSuccess}
        </Alert>
      ) : null}
      {gapNotice ? (
        <Alert tone="warning" data-testid="purchase-created-gap-notice">
          {gapNotice}
        </Alert>
      ) : null}
      {actionMessage ? <Alert tone="success">{actionMessage}</Alert> : null}
      {actionError ? <Alert tone="error">{actionError}</Alert> : null}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>
            {copy.detailTitlePrefix} {purchase.voucherNumber}
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusBadgeVariant(purchase.status)}>
              {DOCUMENT_STATUS_LABELS[purchase.status]}
            </Badge>
            <Badge variant={paymentStatusVariant(purchase.paymentStatus)}>
              {PURCHASE_PAYMENT_STATUS_LABELS[purchase.paymentStatus]}
            </Badge>
            <Badge variant={purchase.isCreditFiscal ? 'info' : 'neutral'}>
              {purchase.isCreditFiscal ? copy.creditFiscalYesBadge : copy.creditFiscalNoBadge}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-border/70 bg-muted/40 p-3.5">
              <dt className="text-xs font-semibold text-muted-foreground uppercase">
                {copy.supplierLabel}
              </dt>
              <dd className="mt-1 space-y-0.5">
                <p className="text-base font-bold text-foreground">{purchase.supplier.legalName}</p>
                <p className="font-mono text-xs text-muted-foreground tabular-nums">
                  {DOCUMENT_TYPE_LABELS[purchase.supplier.documentType]}{' '}
                  {purchase.supplier.documentNumber}
                </p>
              </dd>
            </div>

            <div className="rounded-lg border border-border/70 bg-muted/40 p-3.5">
              <dt className="text-xs font-semibold text-muted-foreground uppercase">
                {copy.totalLabel}
              </dt>
              <dd
                data-testid="purchase-detail-total"
                className="mt-1 font-mono text-xl font-bold text-foreground tabular-nums"
              >
                {formatMoneyDisplay(purchase.total, purchase.currency)}
              </dd>
              {purchase.currency === 'USD' ? (
                <dd className="mt-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                  {copy.penEquivalentPrefix}: {formatMoneyDisplay(purchase.totalPen, 'PEN')} (TC{' '}
                  {purchase.exchangeRate})
                </dd>
              ) : null}
            </div>
          </dl>

          <div className="space-y-3">
            <button
              type="button"
              aria-expanded={showBreakdown}
              onClick={() => setShowBreakdown((prev) => !prev)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span>{showBreakdown ? copy.hideBreakdownLabel : copy.showBreakdownLabel}</span>
              {showBreakdown ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {showBreakdown ? (
              <dl
                data-testid="purchase-detail-breakdown"
                className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 text-sm"
              >
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.subtotalLabel}
                  </dt>
                  <dd className="mt-1 font-mono font-bold text-foreground tabular-nums">
                    {formatMoneyDisplay(purchase.subtotal, purchase.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.igvLabel} ({formatIgvPct(purchase.igvRate)})
                  </dt>
                  <dd className="mt-1 font-mono font-bold text-foreground tabular-nums">
                    {formatMoneyDisplay(purchase.igvAmount, purchase.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">{copy.totalLabel}</dt>
                  <dd className="mt-1 font-mono font-bold text-foreground tabular-nums">
                    {formatMoneyDisplay(purchase.total, purchase.currency)}
                  </dd>
                </div>
              </dl>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm text-muted-foreground">
            <div>
              <p>
                {copy.registeredByPrefix}:{' '}
                <span className="font-semibold text-foreground">{purchase.createdByName}</span>
              </p>
              {purchase.notes ? <p className="mt-1 whitespace-pre-line">{purchase.notes}</p> : null}
            </div>

            {canVoid ? (
              <Button
                type="button"
                variant="destructive"
                data-testid="void-purchase-button"
                onClick={() => setVoidDialogOpen(true)}
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                <span>{copy.voidButton}</span>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="purchase-payments-section">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{copy.paymentsSectionTitle}</CardTitle>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              {copy.paidTotalLabel}:{' '}
              <strong className="font-mono text-foreground tabular-nums">
                {formatMoneyDisplay(purchase.paidAmount, purchase.currency)}
              </strong>
            </span>
            {purchase.status === 'confirmed' ? (
              <span>
                {copy.pendingBalanceLabel}:{' '}
                <strong className="font-mono text-foreground tabular-nums">
                  {formatMoneyDisplay(purchase.remainingAmount, purchase.currency)}
                </strong>
              </span>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {purchase.payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">{copy.paymentsEmpty}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {purchase.payments.map((payment) => (
                <li
                  key={payment.id}
                  data-testid={`purchase-payment-row-${payment.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-foreground">
                        {payment.methodLabel}
                      </span>
                      <Badge variant={payment.status === 'settled' ? 'success' : 'neutral'}>
                        {OUTGOING_PAYMENT_STATUS_LABELS[payment.status]}
                      </Badge>
                      <span className="text-xs text-muted-foreground">{payment.accountName}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono tabular-nums">{payment.paymentDate}</span>
                      {payment.referenceNumber ? ` · Op. ${payment.referenceNumber}` : ''}
                      {` · ${payment.createdByName}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono text-base font-bold text-foreground tabular-nums">
                      {formatMoneyDisplay(payment.amount, payment.currency)}
                    </span>

                    {me.role === 'admin' &&
                    payment.status === 'settled' &&
                    purchase.status === 'confirmed' ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid={`reverse-purchase-payment-${payment.id}`}
                        onClick={() => {
                          setReversingPayment(payment);
                          setReverseReason('');
                          setReverseIdempotencyKey(createIdempotencyKey());
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{copy.reversePaymentButton}</span>
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {canPayRemaining ? (
            <div className="flex justify-end">
              <Button
                type="button"
                data-testid="purchase-pay-button"
                onClick={openPayDialog}
                className="min-h-11"
              >
                <Banknote className="h-4 w-4" aria-hidden="true" />
                <span>{copy.payNowButton}</span>
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Register outgoing payment dialog */}
      <Dialog open={payDialogOpen} onOpenChange={setPayDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.payNowButton}</DialogTitle>
            <DialogDescription>
              {copy.pendingBalanceLabel}:{' '}
              {formatMoneyDisplay(purchase.remainingAmount, purchase.currency)}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pay-purchase-amount">{copy.paymentAmountLabel}</Label>
              <Input
                id="pay-purchase-amount"
                data-testid="pay-purchase-amount-input"
                type="text"
                inputMode="decimal"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className="font-mono text-lg font-bold tabular-nums"
              />
            </div>

            {bankingCheck.requiresBankingMethod ? (
              <Alert tone="warning">
                {copy.bankingLawPrefix}{' '}
                <strong className="font-mono">
                  {purchase.currency === 'USD' ? 'US$' : 'S/'} {bankingCheck.thresholdAmount}
                </strong>{' '}
                {copy.bankingLawSuffix}
              </Alert>
            ) : null}

            <div className="space-y-2">
              <Label>{copy.paymentMethodLabel}</Label>
              <div className="grid grid-cols-2 gap-2">
                {enabledPaymentMethods.map((item) => {
                  const allowedKinds = getCompatibleAccountKinds(item.method);
                  const hasAccount = activeCurrencyAccounts.some((acc) => {
                    if (me.role === 'cashier' && acc.kind !== 'cash_box') return false;
                    return allowedKinds.includes(acc.kind);
                  });
                  const disabled =
                    !hasAccount ||
                    (bankingCheck.requiresBankingMethod && !item.isBankingLawCompliant);
                  const isSelected = payMethod?.method === item.method;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        setPayMethod(item);
                        setPayError(null);
                      }}
                      className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors ${
                        disabled
                          ? 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60'
                          : isSelected
                            ? 'cursor-pointer border-primary bg-primary text-primary-foreground'
                            : 'cursor-pointer border-border bg-card text-foreground hover:bg-muted'
                      }`}
                    >
                      <PaymentMethodIcon method={item.method} className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.effectiveLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {payMethod ? (
              <div className="space-y-1.5">
                <Label htmlFor="pay-purchase-account">{copy.accountLabel}</Label>
                <Select
                  id="pay-purchase-account"
                  value={payAccountId}
                  onChange={(e) => setPayAccountId(e.target.value)}
                >
                  {compatibleAccountsForPay.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} ({formatMoneyDisplay(acc.balance, acc.currency)})
                    </option>
                  ))}
                </Select>
              </div>
            ) : null}

            {payMethod?.requiresReference ? (
              <div className="space-y-1.5">
                <Label htmlFor="pay-purchase-ref">{copy.referenceLabel}</Label>
                <Input
                  id="pay-purchase-ref"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder={copy.referencePlaceholder}
                  className="font-mono"
                />
              </div>
            ) : null}

            {payError ? <Alert tone="error">{payError}</Alert> : null}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPayDialogOpen(false)}
              disabled={payMutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              data-testid="confirm-pay-purchase-button"
              onClick={() => payMutation.mutate()}
              disabled={
                payMutation.isPending ||
                !payMethod ||
                !payAccountId ||
                !payAmount.trim() ||
                (payMethod.requiresReference && !payRef.trim())
              }
            >
              {payMutation.isPending ? copy.payingButton : copy.confirmPayButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reverse outgoing payment dialog */}
      <Dialog
        open={Boolean(reversingPayment)}
        onOpenChange={(open) => {
          if (!open) setReversingPayment(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.reverseDialogTitle}</DialogTitle>
            <DialogDescription>{copy.reverseDialogDescription}</DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="reverse-purchase-reason">
              {UI_COPY.salePayments.reverseReasonLabel}
            </Label>
            <Input
              id="reverse-purchase-reason"
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder={UI_COPY.salePayments.reverseReasonPlaceholder}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setReversingPayment(null)}
              disabled={reverseMutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => reversingPayment && reverseMutation.mutate(reversingPayment.id)}
              disabled={reverseMutation.isPending}
            >
              {reverseMutation.isPending
                ? UI_COPY.salePayments.reversingButton
                : UI_COPY.salePayments.confirmReverseButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Void purchase dialog */}
      <Dialog open={voidDialogOpen} onOpenChange={setVoidDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.voidDialogTitle}</DialogTitle>
            <DialogDescription>{copy.voidDialogDescription}</DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="void-purchase-reason">{copy.voidReasonLabel}</Label>
            <Input
              id="void-purchase-reason"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder={copy.voidReasonPlaceholder}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setVoidDialogOpen(false)}
              disabled={voidMutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              data-testid="confirm-void-purchase-button"
              onClick={() => voidMutation.mutate()}
              disabled={voidMutation.isPending}
            >
              {voidMutation.isPending ? copy.voidingButton : copy.voidConfirmButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
