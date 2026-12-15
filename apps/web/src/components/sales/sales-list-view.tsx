'use client';

import {
  DOCUMENT_STATUS_LABELS,
  PAYMENT_CONDITION_LABELS,
  SALE_PAYMENT_STATUS_LABELS,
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
  Input,
  Label,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gestion-comercial/ui-web';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowRight, Plus, ReceiptText, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { fetchSales, type MeResponse, type Sale } from '../../lib/api';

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

function sunatBadgeVariant(
  sunatStatus: Sale['sunatStatus'],
): 'success' | 'warning' | 'destructive' | 'info' | 'neutral' {
  switch (sunatStatus) {
    case 'accepted':
      return 'success';
    case 'observed':
    case 'pending':
      return 'warning';
    case 'rejected':
    case 'voided':
      return 'destructive';
    default:
      return 'neutral';
  }
}

function paymentStatusVariant(
  status: Sale['paymentStatus'],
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

export function SalesListView({ me }: { me: MeResponse }) {
  const copy = UI_COPY.sales;
  const canCreate = me.role !== 'accountant';
  const isReadOnly = me.role === 'accountant';

  const [searchInput, setSearchInput] = useState('');
  const [statusFilter, setStatusFilter] = useState<'' | 'confirmed' | 'voided'>('');
  const [conditionFilter, setConditionFilter] = useState<'' | 'cash' | 'credit'>('');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<
    '' | 'pending' | 'partial' | 'paid' | 'overdue' | 'voided'
  >('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const trimmedSearch = searchInput.trim();
  const hasFilters = Boolean(
    trimmedSearch || statusFilter || conditionFilter || paymentStatusFilter || fromDate || toDate,
  );

  const salesQuery = useInfiniteQuery({
    queryKey: [
      'sales',
      trimmedSearch,
      statusFilter,
      conditionFilter,
      paymentStatusFilter,
      fromDate,
      toDate,
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fetchSales({
        q: trimmedSearch || undefined,
        status: statusFilter || undefined,
        paymentCondition: conditionFilter || undefined,
        paymentStatus: paymentStatusFilter || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        limit: 25,
        cursor: pageParam,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const items = salesQuery.data?.pages.flatMap((page) => page.items) ?? [];

  function clearFilters() {
    setSearchInput('');
    setStatusFilter('');
    setConditionFilter('');
    setPaymentStatusFilter('');
    setFromDate('');
    setToDate('');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {copy.listTitle}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{copy.listSubtitle}</p>
        </div>

        {canCreate ? (
          <Link
            href="/ventas/nueva"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{copy.newSaleButton}</span>
          </Link>
        ) : null}
      </div>

      {isReadOnly ? <Alert tone="info">{copy.readOnlyBanner}</Alert> : null}
      {me.role === 'seller' ? <Alert tone="info">{copy.sellerScopeHint}</Alert> : null}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{copy.searchLabel}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="sales-search">{copy.searchLabel}</Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="sales-search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={copy.searchPlaceholder}
                  className="pl-9"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sales-status-filter">{copy.statusFilterLabel}</Label>
              <Select
                id="sales-status-filter"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as '' | 'confirmed' | 'voided')}
              >
                <option value="">{copy.allStatusesOption}</option>
                <option value="confirmed">{DOCUMENT_STATUS_LABELS.confirmed}</option>
                <option value="voided">{DOCUMENT_STATUS_LABELS.voided}</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sales-condition-filter">{copy.paymentConditionLabel}</Label>
              <Select
                id="sales-condition-filter"
                value={conditionFilter}
                onChange={(e) => setConditionFilter(e.target.value as '' | 'cash' | 'credit')}
              >
                <option value="">{copy.allConditionsOption}</option>
                <option value="cash">{PAYMENT_CONDITION_LABELS.cash}</option>
                <option value="credit">{PAYMENT_CONDITION_LABELS.credit}</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sales-payment-status-filter">{copy.paymentStatusFilterLabel}</Label>
              <Select
                id="sales-payment-status-filter"
                value={paymentStatusFilter}
                onChange={(e) =>
                  setPaymentStatusFilter(
                    e.target.value as '' | 'pending' | 'partial' | 'paid' | 'overdue' | 'voided',
                  )
                }
              >
                <option value="">{copy.allPaymentStatusesOption}</option>
                <option value="pending">{SALE_PAYMENT_STATUS_LABELS.pending}</option>
                <option value="partial">{SALE_PAYMENT_STATUS_LABELS.partial}</option>
                <option value="paid">{SALE_PAYMENT_STATUS_LABELS.paid}</option>
                <option value="overdue">{SALE_PAYMENT_STATUS_LABELS.overdue}</option>
                <option value="voided">{SALE_PAYMENT_STATUS_LABELS.voided}</option>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-2 md:col-span-2">
              <div className="space-y-1.5">
                <Label htmlFor="sales-from-date">{copy.fromDateLabel}</Label>
                <Input
                  id="sales-from-date"
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sales-to-date">{copy.toDateLabel}</Label>
                <Input
                  id="sales-to-date"
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                />
              </div>
            </div>
          </div>

          {hasFilters ? (
            <div className="flex justify-end">
              <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                <X className="h-4 w-4" aria-hidden="true" />
                <span>{copy.clearFiltersButton}</span>
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {salesQuery.isLoading ? (
        <Card aria-busy="true">
          <div className="space-y-3 py-2">
            <div className="h-5 w-48 animate-pulse rounded bg-muted" />
            <div className="h-12 w-full animate-pulse rounded bg-muted" />
            <div className="h-12 w-full animate-pulse rounded bg-muted" />
          </div>
        </Card>
      ) : salesQuery.error ? (
        <Alert tone="error">
          {salesQuery.error instanceof Error
            ? salesQuery.error.message
            : 'No pudimos cargar tus ventas.'}
        </Alert>
      ) : items.length === 0 ? (
        <Card className="space-y-4 text-center sm:py-10">
          <div className="mx-auto inline-flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <ReceiptText className="h-6 w-6" aria-hidden="true" />
          </div>
          {hasFilters ? (
            <>
              <p className="text-base font-semibold text-foreground">
                {trimmedSearch
                  ? `${copy.noResultsPrefix} “${trimmedSearch}”.`
                  : copy.noResultsFiltered}
              </p>
              <div className="flex justify-center">
                <Button type="button" variant="outline" onClick={clearFilters}>
                  <X className="h-4 w-4" aria-hidden="true" />
                  <span>{trimmedSearch ? copy.clearSearchButton : copy.clearFiltersButton}</span>
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-foreground">{copy.emptyTitle}</h2>
                <p className="text-sm text-muted-foreground">{copy.emptyDescription}</p>
              </div>
              {canCreate ? (
                <div className="flex justify-center">
                  <Link
                    href="/ventas/nueva"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{copy.emptyAction}</span>
                  </Link>
                </div>
              ) : null}
            </>
          )}
        </Card>
      ) : (
        <>
          {/* Desktop table */}
          <Card className="hidden overflow-hidden p-0 md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Comprobante</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Detalle</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id} data-testid={`sale-row-${item.voucherNumber ?? item.id}`}>
                    <TableCell>
                      <div className="space-y-1">
                        <p className="font-mono text-sm font-bold text-foreground tabular-nums">
                          {item.voucherNumber ?? VOUCHER_TYPE_LABELS[item.voucherType]}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">
                            {VOUCHER_TYPE_LABELS[item.voucherType]}
                          </span>
                          {item.origin === 'external' ? (
                            <Badge variant="info">Histórico</Badge>
                          ) : null}
                          {item.sunatStatus !== 'not_applicable' ? (
                            <Badge variant={sunatBadgeVariant(item.sunatStatus)}>
                              {SUNAT_STATUS_LABELS[item.sunatStatus]}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-sm tabular-nums">
                      {item.issueDate}
                    </TableCell>
                    <TableCell>
                      {item.counterparty ? (
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">
                            {item.counterparty.legalName}
                          </p>
                          <p className="font-mono text-xs text-muted-foreground tabular-nums">
                            {item.counterparty.documentNumber}
                          </p>
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {copy.voidedNoCustomerLabel}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={item.paymentCondition === 'credit' ? 'info' : 'neutral'}>
                          {PAYMENT_CONDITION_LABELS[item.paymentCondition]}
                        </Badge>
                        <Badge variant={paymentStatusVariant(item.paymentStatus)}>
                          {SALE_PAYMENT_STATUS_LABELS[item.paymentStatus]}
                        </Badge>
                        {item.status === 'voided' ? (
                          <Badge variant={statusBadgeVariant(item.status)}>
                            {DOCUMENT_STATUS_LABELS[item.status]}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <p className="font-mono text-sm font-bold text-foreground tabular-nums">
                        {formatMoneyDisplay(item.total, item.currency)}
                      </p>
                      {item.status === 'confirmed' && item.paymentStatus !== 'paid' ? (
                        <p className="font-mono text-xs text-muted-foreground tabular-nums">
                          Falta {formatMoneyDisplay(item.remainingAmount, item.currency)}
                        </p>
                      ) : item.currency === 'USD' ? (
                        <p className="font-mono text-xs text-muted-foreground tabular-nums">
                          {formatMoneyDisplay(item.totalPen, 'PEN')}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <Link
                        href={`/ventas/${item.id}`}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span>Ver</span>
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile stacked cards */}
          <div className="grid gap-3 md:hidden">
            {items.map((item) => (
              <Card
                key={item.id}
                className="space-y-3"
                data-testid={`sale-card-${item.voucherNumber ?? item.id}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="font-mono text-base font-bold text-foreground tabular-nums">
                      {item.voucherNumber ?? VOUCHER_TYPE_LABELS[item.voucherType]}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {VOUCHER_TYPE_LABELS[item.voucherType]} ·{' '}
                      <span className="font-mono tabular-nums">{item.issueDate}</span>
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-base font-bold text-foreground tabular-nums">
                      {formatMoneyDisplay(item.total, item.currency)}
                    </p>
                    {item.currency === 'USD' ? (
                      <p className="font-mono text-xs text-muted-foreground tabular-nums">
                        {formatMoneyDisplay(item.totalPen, 'PEN')}
                      </p>
                    ) : null}
                  </div>
                </div>

                <p className="truncate text-sm font-medium text-foreground">
                  {item.counterparty ? item.counterparty.legalName : copy.voidedNoCustomerLabel}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={item.paymentCondition === 'credit' ? 'info' : 'neutral'}>
                      {PAYMENT_CONDITION_LABELS[item.paymentCondition]}
                    </Badge>
                    <Badge variant={paymentStatusVariant(item.paymentStatus)}>
                      {SALE_PAYMENT_STATUS_LABELS[item.paymentStatus]}
                    </Badge>
                    {item.sunatStatus !== 'not_applicable' ? (
                      <Badge variant={sunatBadgeVariant(item.sunatStatus)}>
                        {SUNAT_STATUS_LABELS[item.sunatStatus]}
                      </Badge>
                    ) : null}
                  </div>
                  <Link
                    href={`/ventas/${item.id}`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span>Ver detalle</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </Card>
            ))}
          </div>

          {salesQuery.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => salesQuery.fetchNextPage()}
                disabled={salesQuery.isFetchingNextPage}
              >
                {salesQuery.isFetchingNextPage ? 'Cargando...' : copy.loadMoreButton}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
