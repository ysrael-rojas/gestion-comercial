'use client';

import {
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  OBLIGATION_STATUS_LABELS,
  OUTGOING_PAYMENT_STATUS_LABELS,
  PAYMENT_CONDITION_LABELS,
  PURCHASE_PAYMENT_STATUS_LABELS,
  UI_COPY,
  VOUCHER_TYPE_LABELS,
} from '@gestion-comercial/copy';
import { Money } from '@gestion-comercial/domain';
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
import {
  ArrowLeft,
  Ban,
  Banknote,
  ChevronDown,
  ChevronUp,
  FileText,
  Plus,
  RotateCcw,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import {
  ApiError,
  fetchPaymentReceipt,
  fetchPurchase,
  type MeResponse,
  type Payment,
  type PaymentReceipt,
  type Purchase,
  reversePaymentItem,
  voidPurchaseItem,
} from '../../lib/api';
import { PaymentReceiptDialog } from '../payments/payment-receipt-dialog';
import { RecordPaymentDialog } from '../payments/record-payment-dialog';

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
    case 'overdue':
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
  const receiptCopy = UI_COPY.paymentReceipt;
  const searchParams = useSearchParams();
  const justCreated = searchParams.get('created') === '1';
  const gapNotice = searchParams.get('gap');
  const queryClient = useQueryClient();

  const [showBreakdown, setShowBreakdown] = useState(false);
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<PaymentReceipt | null>(null);
  const [receiptDialogOpen, setReceiptDialogOpen] = useState(false);
  const [loadingReceiptId, setLoadingReceiptId] = useState<string | null>(null);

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
  const purchase = purchaseQuery.data;

  async function handleViewReceipt(receiptId: string) {
    setActionError(null);
    setLoadingReceiptId(receiptId);
    try {
      const receipt = await fetchPaymentReceipt(receiptId);
      setActiveReceipt(receipt);
      setReceiptDialogOpen(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No pudimos cargar el recibo de pago.');
    } finally {
      setLoadingReceiptId(null);
    }
  }

  const reverseMutation = useMutation({
    mutationFn: (paymentId: string) =>
      reversePaymentItem(paymentId, reverseIdempotencyKey, reverseReason),
    onSuccess: async () => {
      const reversedReceiptId = reversingPayment?.receiptId ?? null;
      setReversingPayment(null);
      setReverseReason('');
      setReverseIdempotencyKey(createIdempotencyKey());
      setActionError(null);
      setActionMessage(copy.reverseSuccess);
      if (reversedReceiptId && activeReceipt?.id === reversedReceiptId) {
        fetchPaymentReceipt(reversedReceiptId)
          .then(setActiveReceipt)
          .catch(() => {});
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchases', 'detail', purchaseId] }),
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['obligations'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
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
        queryClient.invalidateQueries({ queryKey: ['obligations'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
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

      {justCreated && !actionMessage ? <Alert tone="success">{copy.createSuccess}</Alert> : null}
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
            <Badge variant={purchase.paymentCondition === 'credit' ? 'info' : 'neutral'}>
              {PAYMENT_CONDITION_LABELS[purchase.paymentCondition]}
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
              {purchase.paymentCondition === 'credit' && purchase.creditDueDate ? (
                <p className="mt-1">
                  {copy.creditDueDateLabel}:{' '}
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {purchase.creditDueDate}
                  </span>
                  {purchase.installmentCount > 1 ? ` · ${purchase.installmentCount} cuotas` : ''}
                </p>
              ) : null}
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

      {purchase.obligations.length > 0 ? (
        <Card data-testid="purchase-obligations-section">
          <CardHeader>
            <CardTitle>{copy.scheduleTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {purchase.obligations.map((ob, idx) => (
              <div
                key={ob.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-foreground">
                    Cuota {idx + 1}/{purchase.obligations.length}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    Vence {ob.dueDate}
                  </span>
                  <Badge variant={ob.status === 'settled' ? 'success' : 'warning'}>
                    {OBLIGATION_STATUS_LABELS[ob.status]}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
                  <span>
                    Esperado:{' '}
                    <strong>{formatMoneyDisplay(ob.expectedAmount, purchase.currency)}</strong>
                  </span>
                  <span>
                    Pagado:{' '}
                    <strong>{formatMoneyDisplay(ob.settledAmount, purchase.currency)}</strong>
                  </span>
                  <span>
                    Pendiente:{' '}
                    <strong className="text-foreground">
                      {formatMoneyDisplay(ob.remainingAmount, purchase.currency)}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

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
                      {payment.receiptNumber ? (
                        <Badge variant="neutral" className="font-mono">
                          {payment.receiptNumber}
                        </Badge>
                      ) : null}
                      <span className="text-xs text-muted-foreground">{payment.accountName}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono tabular-nums">{payment.paymentDate}</span>
                      {payment.referenceNumber ? ` · Op. ${payment.referenceNumber}` : ''}
                      {` · ${payment.createdByName}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-base font-bold text-foreground tabular-nums">
                      {formatMoneyDisplay(payment.amount, payment.currency)}
                    </span>

                    {payment.receiptId ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid={`view-receipt-${payment.receiptId}`}
                        disabled={loadingReceiptId === payment.receiptId}
                        onClick={() => {
                          if (payment.receiptId) {
                            void handleViewReceipt(payment.receiptId);
                          }
                        }}
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{receiptCopy.viewReceiptButton}</span>
                      </Button>
                    ) : null}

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
                onClick={() => setPayDialogOpen(true)}
                className="min-h-11"
              >
                <Banknote className="h-4 w-4" aria-hidden="true" />
                <span>{copy.payNowButton}</span>
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <RecordPaymentDialog
        open={payDialogOpen}
        onOpenChange={setPayDialogOpen}
        mode="purchase"
        documentId={purchase.id}
        documentLabel={purchase.voucherNumber}
        issueDate={purchase.issueDate}
        currency={purchase.currency}
        maxAmount={purchase.remainingAmount}
        documentTotal={purchase.total}
        obligations={purchase.obligations.map((ob, idx) => ({
          id: ob.id,
          installmentNumber: idx + 1,
          dueDate: ob.dueDate,
          remainingAmount: ob.remainingAmount,
        }))}
        me={me}
        onSuccess={async (receipt) => {
          setActionError(null);
          setActionMessage(copy.paySuccess);
          setActiveReceipt(receipt);
          setReceiptDialogOpen(true);
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['purchases', 'detail', purchaseId] }),
            queryClient.invalidateQueries({ queryKey: ['purchases'] }),
            queryClient.invalidateQueries({ queryKey: ['obligations'] }),
            queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
            queryClient.invalidateQueries({ queryKey: ['accounts'] }),
            queryClient.invalidateQueries({ queryKey: ['ledger'] }),
            queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
          ]);
        }}
      />

      <PaymentReceiptDialog
        receipt={activeReceipt}
        open={receiptDialogOpen}
        onOpenChange={setReceiptDialogOpen}
      />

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

          {reversingPayment &&
          reversingPayment.saleId === null &&
          reversingPayment.purchaseId === null ? (
            <Alert tone="warning">{UI_COPY.batchPayment.reverseMultiVoucherWarning}</Alert>
          ) : null}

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
