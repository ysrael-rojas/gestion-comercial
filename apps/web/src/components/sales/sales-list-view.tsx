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
  type ColumnDef,
  DataTable,
  Input,
  Label,
  Select,
} from '@gestion-comercial/ui-web';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowRight, Plus, ReceiptText, Search, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchSales, type MeResponse, type Sale } from '../../lib/api';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { useUrlTableState } from '../../lib/use-url-table-state';

const SALE_SORT_KEYS = ['issueDate', 'voucherNumber', 'counterparty', 'total', 'status'] as const;
type SaleSortKey = (typeof SALE_SORT_KEYS)[number];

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

  const tableState = useUrlTableState<SaleSortKey>({
    defaultLimit: 25,
    defaultSortBy: 'issueDate',
    defaultSortDir: 'desc',
    allowedSortKeys: SALE_SORT_KEYS,
  });

  const urlQuery = tableState.getParam('q');
  const statusFilter = tableState.getParam('status') as '' | 'confirmed' | 'voided';
  const conditionFilter = tableState.getParam('paymentCondition') as '' | 'cash' | 'credit';
  const paymentStatusFilter = tableState.getParam('paymentStatus') as
    | ''
    | 'pending'
    | 'partial'
    | 'paid'
    | 'overdue'
    | 'voided';
  const fromDate = tableState.getParam('from');
  const toDate = tableState.getParam('to');

  const { updateParams } = tableState;
  const [searchInput, setSearchInput] = useState(urlQuery);
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 300);
  const lastSyncedQueryRef = useRef(urlQuery);

  useEffect(() => {
    if (urlQuery !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = urlQuery;
      setSearchInput(urlQuery);
    }
  }, [urlQuery]);

  useEffect(() => {
    if (debouncedSearch !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = debouncedSearch;
      updateParams({ q: debouncedSearch || null }, true);
    }
  }, [debouncedSearch, updateParams]);

  const hasFilters = Boolean(
    urlQuery || statusFilter || conditionFilter || paymentStatusFilter || fromDate || toDate,
  );

  const salesQuery = useQuery({
    queryKey: [
      'sales',
      tableState.page,
      tableState.limit,
      tableState.sortBy,
      tableState.sortDir,
      urlQuery,
      statusFilter,
      conditionFilter,
      paymentStatusFilter,
      fromDate,
      toDate,
    ],
    placeholderData: keepPreviousData,
    queryFn: () =>
      fetchSales({
        q: urlQuery || undefined,
        status: statusFilter || undefined,
        paymentCondition: conditionFilter || undefined,
        paymentStatus: paymentStatusFilter || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        limit: tableState.limit,
        page: tableState.page,
        sortBy: tableState.sortBy,
        sortDir: tableState.sortDir,
      }),
  });

  const items = salesQuery.data?.items ?? [];
  const totalCount = salesQuery.data?.totalCount ?? 0;

  function clearFilters() {
    setSearchInput('');
    tableState.clearAll();
  }

  const columns = useMemo<ColumnDef<Sale, unknown>[]>(
    () => [
      {
        id: 'voucherNumber',
        accessorFn: (row) => row.voucherNumber ?? '',
        meta: { label: 'Comprobante', sortKey: 'voucherNumber', hideable: false },
        header: 'Comprobante',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-1">
              <p className="font-mono text-sm font-bold text-foreground tabular-nums">
                {item.voucherNumber ?? VOUCHER_TYPE_LABELS[item.voucherType]}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">
                  {VOUCHER_TYPE_LABELS[item.voucherType]}
                </span>
                {item.origin === 'external' ? <Badge variant="info">Histórico</Badge> : null}
                {item.sunatStatus !== 'not_applicable' ? (
                  <Badge variant={sunatBadgeVariant(item.sunatStatus)}>
                    {SUNAT_STATUS_LABELS[item.sunatStatus]}
                  </Badge>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        id: 'issueDate',
        accessorKey: 'issueDate',
        meta: {
          label: 'Fecha',
          sortKey: 'issueDate',
          cellClassName: 'font-mono text-sm tabular-nums whitespace-nowrap',
        },
        header: 'Fecha',
      },
      {
        id: 'counterparty',
        accessorFn: (row) => row.counterparty?.legalName ?? '',
        meta: { label: 'Cliente', sortKey: 'counterparty' },
        header: 'Cliente',
        cell: ({ row }) => {
          const item = row.original;
          return item.counterparty ? (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                {item.counterparty.legalName}
              </p>
              <p className="font-mono text-xs text-muted-foreground tabular-nums">
                {item.counterparty.documentNumber}
              </p>
            </div>
          ) : (
            <span className="text-sm text-muted-foreground">{copy.voidedNoCustomerLabel}</span>
          );
        },
      },
      {
        id: 'status',
        accessorKey: 'status',
        meta: { label: 'Estado', sortKey: 'status' },
        header: 'Estado',
        cell: ({ row }) => {
          const item = row.original;
          return (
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
          );
        },
      },
      {
        id: 'total',
        accessorKey: 'total',
        meta: { label: 'Total', sortKey: 'total', align: 'right' },
        header: 'Total',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="text-right">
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
            </div>
          );
        },
      },
      {
        id: 'actions',
        enableSorting: false,
        meta: { label: 'Detalle', align: 'right', hideable: false },
        header: 'Detalle',
        cell: ({ row }) => (
          <Link
            href={`/ventas/${row.original.id}`}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>Ver</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        ),
      },
    ],
    [],
  );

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
                onChange={(e) => tableState.updateParams({ status: e.target.value || null }, true)}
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
                onChange={(e) =>
                  tableState.updateParams({ paymentCondition: e.target.value || null }, true)
                }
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
                  tableState.updateParams({ paymentStatus: e.target.value || null }, true)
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
                  onChange={(e) => tableState.updateParams({ from: e.target.value || null }, true)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sales-to-date">{copy.toDateLabel}</Label>
                <Input
                  id="sales-to-date"
                  type="date"
                  value={toDate}
                  onChange={(e) => tableState.updateParams({ to: e.target.value || null }, true)}
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <DataTable
        tableId="sales"
        columns={columns}
        data={items}
        getRowId={(row) => row.id}
        getRowTestId={(row) => `sale-row-${row.voucherNumber ?? row.id}`}
        manualPagination
        page={tableState.page}
        pageSize={tableState.limit}
        totalCount={totalCount}
        onPageChange={tableState.setPage}
        onPageSizeChange={tableState.setLimit}
        manualSorting
        sortBy={tableState.sortBy}
        sortDir={tableState.sortDir}
        onSortChange={tableState.setSort}
        isLoading={salesQuery.isLoading}
        isFetching={salesQuery.isFetching}
        errorMessage={
          salesQuery.error
            ? salesQuery.error instanceof Error
              ? salesQuery.error.message
              : 'No pudimos cargar tus ventas.'
            : null
        }
        hasActiveFilters={hasFilters}
        onResetFilters={clearFilters}
        toolbarLeft={
          <span className="text-xs font-semibold text-slate-700 tabular-nums">
            {totalCount} {totalCount === 1 ? 'venta' : 'ventas'}
          </span>
        }
        emptyIcon={<ReceiptText className="h-6 w-6" aria-hidden="true" />}
        emptyTitle={
          hasFilters
            ? urlQuery
              ? `${copy.noResultsPrefix} “${urlQuery}”.`
              : copy.noResultsFiltered
            : copy.emptyTitle
        }
        emptyDescription={hasFilters ? undefined : copy.emptyDescription}
        emptyAction={
          hasFilters ? (
            <Button type="button" variant="outline" onClick={clearFilters}>
              <X className="h-4 w-4" aria-hidden="true" />
              <span>{urlQuery ? copy.clearSearchButton : copy.clearFiltersButton}</span>
            </Button>
          ) : canCreate ? (
            <Link
              href="/ventas/nueva"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{copy.emptyAction}</span>
            </Link>
          ) : null
        }
        labels={UI_COPY.dataTable}
        renderMobileCard={(item) => (
          <div className="space-y-3" data-testid={`sale-card-${item.voucherNumber ?? item.id}`}>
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
          </div>
        )}
      />
    </div>
  );
}
