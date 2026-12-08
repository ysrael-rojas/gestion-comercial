'use client';

import {
  DOCUMENT_ORIGIN_LABELS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  PAYMENT_STATUS_LABELS,
  SUNAT_STATUS_LABELS,
  UI_COPY,
  VOUCHER_TYPE_LABELS,
} from '@gestion-comercial/copy';
import { evaluateBankingLaw, type LegalThresholdRuleInput, Money } from '@gestion-comercial/domain';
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
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ban, Banknote, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  ApiError,
  createPaymentItem,
  fetchPaymentMethodsConfig,
  fetchPayments,
  fetchSale,
  type MeResponse,
  type Payment,
  type PaymentMethodConfigItem,
  reversePaymentItem,
  type Sale,
  voidSaleItem,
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

function statusBadgeVariant(status: Sale['status']): 'success' | 'destructive' | 'neutral' {
  if (status === 'confirmed') return 'success';
  if (status === 'voided') return 'destructive';
  return 'neutral';
}

function formatIgvPct(rate: string): string {
  const num = Number.parseFloat(rate);
  if (!Number.isFinite(num)) return rate;
  return `${(num * 100).toFixed(2).replace(/\.00$/, '')}%`;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function SaleDetailView({ saleId, me }: { saleId: string; me: MeResponse }) {
  const copy = UI_COPY.sales;
  const paymentsCopy = UI_COPY.salePayments;
  const searchParams = useSearchParams();
  const justCreated = searchParams.get('created') === '1';
  const queryClient = useQueryClient();

  const [showBreakdown, setShowBreakdown] = useState(false);
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [reversingPayment, setReversingPayment] = useState<Payment | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseIdempotencyKey, setReverseIdempotencyKey] = useState(() => createIdempotencyKey());
  const [collectDialogOpen, setCollectDialogOpen] = useState(false);
  const [collectAmount, setCollectAmount] = useState('');
  const [collectMethod, setCollectMethod] = useState<PaymentMethodConfigItem | null>(null);
  const [collectRef, setCollectRef] = useState('');
  const [collectIdempotencyKey, setCollectIdempotencyKey] = useState(() => createIdempotencyKey());
  const [collectError, setCollectError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const saleQuery = useQuery({
    queryKey: ['sales', 'detail', saleId],
    queryFn: () => fetchSale(saleId),
  });

  const paymentsQuery = useQuery({
    queryKey: ['payments', 'by-sale', saleId],
    queryFn: () => fetchPayments({ saleId, limit: 50 }),
    enabled: Boolean(saleQuery.data),
  });

  const methodsQuery = useQuery({
    queryKey: ['config', 'payment-methods'],
    queryFn: fetchPaymentMethodsConfig,
    enabled: me.role !== 'accountant' && saleQuery.data?.status === 'confirmed',
  });

  const voidMutation = useMutation({
    mutationFn: () => voidSaleItem(saleId, voidReason),
    onSuccess: (updated) => {
      queryClient.setQueryData(['sales', 'detail', saleId], updated);
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      setVoidDialogOpen(false);
      setVoidReason('');
      setActionError(null);
      setActionMessage(copy.voidSuccess);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError(err.message);
      } else {
        setActionError('No pudimos anular el comprobante.');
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
      setActionMessage(paymentsCopy.reverseSuccess);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['payments', 'by-sale', saleId] }),
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError(err.message);
      } else {
        setActionError('No pudimos revertir el cobro.');
      }
    },
  });

  const createPaymentMutation = useMutation({
    mutationFn: () => {
      if (!collectMethod) {
        throw new Error('Selecciona una forma de pago.');
      }
      return createPaymentItem(collectIdempotencyKey, {
        saleId,
        method: collectMethod.method,
        amount: collectAmount.trim(),
        referenceNumber: collectMethod.requiresReference ? collectRef.trim() : null,
      });
    },
    onSuccess: async () => {
      setCollectDialogOpen(false);
      setCollectAmount('');
      setCollectRef('');
      setCollectError(null);
      setCollectIdempotencyKey(createIdempotencyKey());
      setActionError(null);
      setActionMessage(paymentsCopy.collectSuccess);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['payments', 'by-sale', saleId] }),
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
      ]);
    },
    onError: (err) => {
      setCollectError(err instanceof Error ? err.message : 'No pudimos registrar el cobro.');
    },
  });

  const salePayments = paymentsQuery.data?.items ?? [];
  const settledTotal = useMemo(() => {
    let acc = Money.zero();
    for (const p of salePayments) {
      if (p.status === 'settled') {
        acc = acc.add(Money.fromString(p.amount));
      }
    }
    return acc;
  }, [salePayments]);

  const remainingMoney = useMemo(() => {
    if (!saleQuery.data) return Money.zero();
    const diff = Money.fromString(saleQuery.data.total).sub(settledTotal);
    return diff.lt(Money.zero()) ? Money.zero() : diff;
  }, [saleQuery.data, settledTotal]);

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
    if (!saleQuery.data) return { requiresBankingMethod: false, thresholdAmount: '2000.00' };
    return evaluateBankingLaw({
      amount: saleQuery.data.total,
      currency: saleQuery.data.currency,
      thresholds: thresholdsList,
      issueDate: saleQuery.data.issueDate,
    });
  }, [saleQuery.data, thresholdsList]);

  if (saleQuery.isLoading) {
    return (
      <Card aria-busy="true">
        <div className="space-y-3 py-4">
          <div className="h-6 w-48 animate-pulse rounded bg-muted" />
          <div className="h-12 w-full animate-pulse rounded bg-muted" />
        </div>
      </Card>
    );
  }

  if (saleQuery.error || !saleQuery.data) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Alert tone="error">
          {saleQuery.error instanceof Error
            ? saleQuery.error.message
            : 'No pudimos cargar el detalle de esta venta.'}
        </Alert>
        <Link
          href="/ventas"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.backToListButton}</span>
        </Link>
      </div>
    );
  }

  const sale = saleQuery.data;
  const hasSettledPayments = salePayments.some((p) => p.status === 'settled');
  const canVoid = me.role === 'admin' && sale.status !== 'voided' && !hasSettledPayments;
  const canCollectRemaining =
    me.role !== 'accountant' && sale.status === 'confirmed' && remainingMoney.isPositive();
  const enabledPaymentMethods = (methodsQuery.data?.items ?? []).filter(
    (item) => item.isEnabled && !item.isCreditDeferred,
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            data-testid="sale-detail-heading"
            className="font-mono text-2xl font-bold tracking-tight text-foreground tabular-nums sm:text-3xl"
          >
            {sale.voucherNumber ?? VOUCHER_TYPE_LABELS[sale.voucherType]}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {VOUCHER_TYPE_LABELS[sale.voucherType]} ·{' '}
            <span className="font-mono tabular-nums">{sale.issueDate}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/ventas"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{copy.backToListButton}</span>
          </Link>

          {me.role !== 'accountant' ? (
            <Link
              href="/ventas/nueva"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
            >
              <span>{copy.newSaleButton}</span>
            </Link>
          ) : null}
        </div>
      </div>

      {justCreated && !actionMessage ? <Alert tone="success">{copy.createdSuccess}</Alert> : null}
      {actionMessage ? <Alert tone="success">{actionMessage}</Alert> : null}
      {actionError ? <Alert tone="error">{actionError}</Alert> : null}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{copy.detailTitle}</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusBadgeVariant(sale.status)}>
              {DOCUMENT_STATUS_LABELS[sale.status]}
            </Badge>
            <Badge variant="info">{DOCUMENT_ORIGIN_LABELS[sale.origin]}</Badge>
            {sale.sunatStatus !== 'not_applicable' ? (
              <Badge variant="neutral">{SUNAT_STATUS_LABELS[sale.sunatStatus]}</Badge>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-6">
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-border/70 bg-muted/40 p-3.5">
              <dt className="text-xs font-semibold text-muted-foreground uppercase">
                {copy.customerLabel}
              </dt>
              {sale.counterparty ? (
                <dd className="mt-1 space-y-0.5">
                  <p className="text-base font-bold text-foreground">
                    {sale.counterparty.legalName}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground tabular-nums">
                    {DOCUMENT_TYPE_LABELS[sale.counterparty.documentType]}{' '}
                    {sale.counterparty.documentNumber}
                  </p>
                </dd>
              ) : (
                <dd className="mt-1 text-sm font-medium text-muted-foreground">
                  {copy.voidedNoCustomerLabel}
                </dd>
              )}
            </div>

            <div className="rounded-lg border border-border/70 bg-muted/40 p-3.5">
              <dt className="text-xs font-semibold text-muted-foreground uppercase">
                {copy.totalInputLabel}
              </dt>
              <dd
                data-testid="sale-detail-total"
                className="mt-1 font-mono text-xl font-bold text-foreground tabular-nums"
              >
                {formatMoneyDisplay(sale.total, sale.currency)}
              </dd>
              {sale.currency === 'USD' ? (
                <dd className="mt-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                  {copy.penEquivalentLabel}: {formatMoneyDisplay(sale.totalPen, 'PEN')} (TC{' '}
                  {sale.exchangeRate})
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
              <span>{showBreakdown ? copy.hideBreakdownButton : copy.showBreakdownButton}</span>
              {showBreakdown ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {showBreakdown ? (
              <dl
                data-testid="detail-igv-breakdown"
                className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 text-sm"
              >
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.breakdownSubtotalLabel}
                  </dt>
                  <dd className="mt-1 font-mono font-bold text-foreground tabular-nums">
                    {formatMoneyDisplay(sale.subtotal, sale.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.breakdownIgvLabel} ({formatIgvPct(sale.igvRate)})
                  </dt>
                  <dd className="mt-1 font-mono font-bold text-foreground tabular-nums">
                    {formatMoneyDisplay(sale.igvAmount, sale.currency)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.breakdownTotalLabel}
                  </dt>
                  <dd className="mt-1 font-mono font-bold text-foreground tabular-nums">
                    {formatMoneyDisplay(sale.total, sale.currency)}
                  </dd>
                </div>
              </dl>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm text-muted-foreground">
            <div>
              <p>
                {copy.registeredByLabel}:{' '}
                <span className="font-semibold text-foreground">{sale.createdByName}</span>
              </p>
              {sale.notes ? <p className="mt-1 whitespace-pre-line">{sale.notes}</p> : null}
            </div>

            {canVoid ? (
              <Button type="button" variant="destructive" onClick={() => setVoidDialogOpen(true)}>
                <Ban className="h-4 w-4" aria-hidden="true" />
                <span>{copy.voidButton}</span>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card data-testid="sale-payments-section">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{paymentsCopy.sectionTitle}</CardTitle>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span>
              {paymentsCopy.settledTotalLabel}:{' '}
              <strong className="font-mono tabular-nums text-foreground">
                {formatMoneyDisplay(settledTotal.toFixed(), sale.currency)}
              </strong>
            </span>
            {sale.status === 'confirmed' ? (
              <span>
                {paymentsCopy.pendingBalanceLabel}:{' '}
                <strong className="font-mono tabular-nums text-foreground">
                  {formatMoneyDisplay(remainingMoney.toFixed(), sale.currency)}
                </strong>
              </span>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {paymentsQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando cobros...</p>
          ) : salePayments.length === 0 ? (
            <p className="text-sm text-muted-foreground">{paymentsCopy.empty}</p>
          ) : (
            <ul className="divide-y divide-border">
              {salePayments.map((payment) => (
                <li
                  key={payment.id}
                  data-testid={`sale-payment-row-${payment.id}`}
                  className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <PaymentMethodIcon method={payment.method} className="h-5 w-5" />
                    </span>
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-foreground">
                          {payment.methodLabel}
                        </span>
                        <Badge variant={payment.status === 'settled' ? 'success' : 'destructive'}>
                          {PAYMENT_STATUS_LABELS[payment.status]}
                        </Badge>
                        {payment.referenceNumber ? (
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {paymentsCopy.referencePrefix} {payment.referenceNumber}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {payment.paymentDate} · {payment.accountName} · {payment.createdByName}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end">
                    <span className="font-mono text-base font-bold text-foreground tabular-nums">
                      {formatMoneyDisplay(payment.amount, payment.currency)}
                    </span>

                    {me.role === 'admin' && payment.status === 'settled' ? (
                      <Button
                        type="button"
                        variant="outline"
                        data-testid={`reverse-payment-${payment.id}`}
                        onClick={() => {
                          setActionError(null);
                          setReverseReason('');
                          setReverseIdempotencyKey(createIdempotencyKey());
                          setReversingPayment(payment);
                        }}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>{paymentsCopy.reverseButton}</span>
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {canCollectRemaining ? (
            <div>
              <Button
                type="button"
                onClick={() => {
                  setCollectError(null);
                  setCollectAmount(remainingMoney.toFixed());
                  setCollectRef('');
                  setCollectIdempotencyKey(createIdempotencyKey());
                  const defaultMethod =
                    enabledPaymentMethods.find(
                      (m) =>
                        m.hasCompatibleAccount &&
                        (!bankingCheck.requiresBankingMethod || m.isBankingLawCompliant),
                    ) ?? null;
                  setCollectMethod(defaultMethod);
                  setCollectDialogOpen(true);
                }}
              >
                <Banknote className="h-4 w-4" aria-hidden="true" />
                <span>{paymentsCopy.collectRemainingButton}</span>
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(reversingPayment)}
        onOpenChange={(open) => !open && setReversingPayment(null)}
      >
        <DialogContent className="bg-card">
          <DialogHeader>
            <DialogTitle>{paymentsCopy.reverseDialogTitle}</DialogTitle>
            <DialogDescription>{paymentsCopy.reverseDialogDescription}</DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="reverse-payment-reason">{paymentsCopy.reverseReasonLabel}</Label>
            <Input
              id="reverse-payment-reason"
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder={paymentsCopy.reverseReasonPlaceholder}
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
                ? paymentsCopy.reversingButton
                : paymentsCopy.confirmReverseButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={collectDialogOpen} onOpenChange={setCollectDialogOpen}>
        <DialogContent className="bg-card sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{paymentsCopy.collectRemainingButton}</DialogTitle>
            <DialogDescription>
              {paymentsCopy.pendingBalanceLabel}:{' '}
              {formatMoneyDisplay(remainingMoney.toFixed(), sale.currency)}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setCollectError(null);
              createPaymentMutation.mutate();
            }}
            className="space-y-4"
          >
            {collectError ? <Alert tone="error">{collectError}</Alert> : null}

            <div className="space-y-1.5">
              <Label htmlFor="detail-collect-amount">Importe ({sale.currency})</Label>
              <Input
                id="detail-collect-amount"
                inputMode="decimal"
                value={collectAmount}
                onChange={(e) => setCollectAmount(e.target.value)}
                required
              />
            </div>

            <div className="space-y-2">
              <Label>{UI_COPY.collect.methodQuestion}</Label>
              {enabledPaymentMethods.every((m) => !m.hasCompatibleAccount) ? (
                <Alert tone="warning" className="space-y-2">
                  <p>{UI_COPY.collect.missingCashBoxMessage}</p>
                  {me.role === 'admin' ? (
                    <Link
                      href="/configuracion/cuentas"
                      className="inline-flex min-h-11 items-center rounded-lg border border-amber-800/40 bg-white px-3 py-1.5 text-sm font-semibold text-amber-950 hover:bg-amber-100"
                    >
                      {UI_COPY.collect.goToAccountsButton}
                    </Link>
                  ) : null}
                </Alert>
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                {enabledPaymentMethods.map((item) => {
                  const blockedByBanking =
                    bankingCheck.requiresBankingMethod && !item.isBankingLawCompliant;
                  const disabled = blockedByBanking || !item.hasCompatibleAccount;
                  const selected = collectMethod?.method === item.method;
                  return (
                    <button
                      key={item.method}
                      type="button"
                      disabled={disabled}
                      onClick={() => setCollectMethod(item)}
                      className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold ${
                        disabled
                          ? 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60'
                          : selected
                            ? 'cursor-pointer border-primary bg-primary text-primary-foreground'
                            : 'cursor-pointer border-border bg-card text-foreground hover:bg-muted'
                      }`}
                    >
                      <PaymentMethodIcon method={item.method} className="h-4 w-4 shrink-0" />
                      <span>{item.effectiveLabel}</span>
                    </button>
                  );
                })}
              </div>
              {bankingCheck.requiresBankingMethod ? (
                <p className="text-xs text-amber-800">
                  {UI_COPY.collect.bankingLawPrefix} {bankingCheck.thresholdAmount}{' '}
                  {UI_COPY.collect.bankingLawSuffix}
                </p>
              ) : null}
            </div>

            {collectMethod?.requiresReference ? (
              <div className="space-y-1.5">
                <Label htmlFor="detail-collect-ref">{UI_COPY.collect.referenceLabel}</Label>
                <Input
                  id="detail-collect-ref"
                  value={collectRef}
                  onChange={(e) => setCollectRef(e.target.value)}
                  placeholder={UI_COPY.collect.referencePlaceholder}
                  required
                />
              </div>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCollectDialogOpen(false)}
                disabled={createPaymentMutation.isPending}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={createPaymentMutation.isPending || !collectMethod}>
                {createPaymentMutation.isPending
                  ? UI_COPY.collect.submittingButton
                  : paymentsCopy.collectRemainingButton}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={voidDialogOpen} onOpenChange={setVoidDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.voidDialogTitle}</DialogTitle>
            <DialogDescription>{copy.voidDialogDescription}</DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="void-sale-reason">{copy.voidReasonLabel}</Label>
            <Input
              id="void-sale-reason"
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
              onClick={() => voidMutation.mutate()}
              disabled={voidMutation.isPending}
            >
              {voidMutation.isPending ? copy.voidingButton : copy.confirmVoidButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
