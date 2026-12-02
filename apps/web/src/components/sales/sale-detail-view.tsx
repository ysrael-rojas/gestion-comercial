'use client';

import {
  DOCUMENT_ORIGIN_LABELS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  SUNAT_STATUS_LABELS,
  UI_COPY,
  VOUCHER_TYPE_LABELS,
} from '@gestion-comercial/copy';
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
import { ArrowLeft, Ban, ChevronDown, ChevronUp } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ApiError, fetchSale, type MeResponse, type Sale, voidSaleItem } from '../../lib/api';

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

export function SaleDetailView({ saleId, me }: { saleId: string; me: MeResponse }) {
  const copy = UI_COPY.sales;
  const searchParams = useSearchParams();
  const justCreated = searchParams.get('created') === '1';
  const queryClient = useQueryClient();

  const [showBreakdown, setShowBreakdown] = useState(false);
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const saleQuery = useQuery({
    queryKey: ['sales', 'detail', saleId],
    queryFn: () => fetchSale(saleId),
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
  const canVoid = me.role === 'admin' && sale.status !== 'voided';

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
