'use client';

import { SELLER_PAYMENT_STATUS_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Alert, Badge, Button, Card } from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import { Banknote, Clock, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { fetchSellerToday, type MeResponse, type SellerTodaySaleItem } from '../../lib/api';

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

function formatAmountDisplay(amount: string, currency: 'PEN' | 'USD' = 'PEN'): string {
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

function paymentStatusVariant(
  status: SellerTodaySaleItem['paymentStatus'],
): 'success' | 'warning' | 'destructive' | 'neutral' {
  if (status === 'paid') return 'success';
  if (status === 'partial' || status === 'pending') return 'warning';
  if (status === 'reversed' || status === 'voided') return 'destructive';
  return 'neutral';
}

export function SellerHomeView({ me: _me }: { me: MeResponse }) {
  const copy = UI_COPY.sellerHome;

  const todayQuery = useQuery({
    queryKey: ['seller', 'today'],
    queryFn: fetchSellerToday,
  });

  const data = todayQuery.data;
  const visibleSales = (data?.recentSales ?? []).slice(0, 4);

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      {/* 1. Botón gigante Nueva venta */}
      <Link
        href="/ventas/nueva"
        data-testid="seller-cobrar-cta"
        className="flex min-h-18 w-full items-center justify-center gap-3 rounded-2xl bg-primary px-6 py-4 text-2xl font-bold tracking-tight text-primary-foreground shadow-md transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Banknote className="h-7 w-7 shrink-0" aria-hidden="true" />
        <span>{copy.collectButton}</span>
      </Link>

      {/* 2. Hoy cobré: S/ ... con hora de actualización */}
      <Card data-testid="seller-hoy-cobre" className="p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-semibold text-foreground">{copy.todayCollectedLabel}</p>
          {data ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {copy.updatedAtPrefix}{' '}
                <span className="font-mono tabular-nums">{formatLimaTimeHHMM(data.asOf)}</span>
              </span>
            </span>
          ) : null}
        </div>

        {todayQuery.isLoading ? (
          <div className="mt-2 h-9 w-40 animate-pulse rounded bg-muted" />
        ) : todayQuery.error ? (
          <div className="mt-2 space-y-2">
            <Alert tone="error">{copy.loadError}</Alert>
            <Button type="button" variant="outline" onClick={() => todayQuery.refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>{copy.retryButton}</span>
            </Button>
          </div>
        ) : (
          <p
            data-testid="seller-hoy-cobre-amount"
            className="mt-1 font-mono text-3xl font-bold tracking-tight text-foreground tabular-nums sm:text-4xl"
          >
            {formatAmountDisplay(data?.hoyCobrePen ?? '0.00', 'PEN')}
          </p>
        )}
      </Card>

      {/* 3. Mis ventas de hoy */}
      <Card data-testid="seller-today-sales" className="p-4 sm:p-5">
        <h2 className="text-base font-bold text-foreground">{copy.todaySalesTitle}</h2>

        {todayQuery.isLoading ? (
          <div className="mt-3 space-y-2">
            <div className="h-12 animate-pulse rounded-lg bg-muted" />
            <div className="h-12 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : visibleSales.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-4 text-center text-sm text-muted-foreground">
            {copy.emptyTodaySales}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {visibleSales.map((sale) => (
              <li key={sale.id}>
                <Link
                  href={`/ventas/${sale.id}`}
                  className="flex min-h-12 items-center justify-between gap-3 py-2.5 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {sale.customerName}
                    </p>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="font-mono tabular-nums">
                        {formatLimaTimeHHMM(sale.createdAt)}
                      </span>
                      {sale.paymentMethodLabel ? <span>· {sale.paymentMethodLabel}</span> : null}
                      {sale.voucherNumber ? (
                        <span className="font-mono tabular-nums">· {sale.voucherNumber}</span>
                      ) : null}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="font-mono text-sm font-bold text-foreground tabular-nums">
                      {formatAmountDisplay(sale.total, sale.currency)}
                    </span>
                    <Badge variant={paymentStatusVariant(sale.paymentStatus)}>
                      {SELLER_PAYMENT_STATUS_LABELS[sale.paymentStatus]}
                    </Badge>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
