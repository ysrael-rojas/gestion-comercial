'use client';

import {
  ACCOUNT_KIND_LABELS,
  DASHBOARD_MOVEMENT_ACTION_LABELS,
  ROLE_LABELS,
  UI_COPY,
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
} from '@gestion-comercial/ui-web';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Clock3,
  CreditCard,
  Info,
  Receipt,
  RefreshCw,
  ShoppingBag,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  type DashboardMovementItem,
  fetchDashboardMovements,
  fetchDashboardToday,
  type MeResponse,
} from '../../lib/api';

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

function formatLimaBusinessDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map((part) => Number(part));
  if (!year || !month || !day) {
    return isoDate;
  }
  const utc = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(utc);
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

interface DailySummaryViewProps {
  me: MeResponse;
}

export function DailySummaryView({ me }: DailySummaryViewProps) {
  const summaryQuery = useQuery({
    queryKey: ['dashboard', 'today'],
    queryFn: fetchDashboardToday,
  });

  const [movementsPage, setMovementsPage] = useState(1);
  const [movementsPageSize, setMovementsPageSize] = useState(10);

  const movementsQuery = useQuery({
    queryKey: ['dashboard', 'movements', movementsPage, movementsPageSize],
    placeholderData: keepPreviousData,
    queryFn: () =>
      fetchDashboardMovements({
        page: movementsPage,
        limit: movementsPageSize,
      }),
  });

  const data = summaryQuery.data;
  const movementItems = movementsQuery.data?.items ?? [];
  const movementsTotalCount = movementsQuery.data?.totalCount ?? 0;
  const isRefreshing = summaryQuery.isFetching || movementsQuery.isFetching;

  const movementColumns = useMemo<ColumnDef<DashboardMovementItem, unknown>[]>(
    () => [
      {
        id: 'time',
        accessorKey: 'occurredAt',
        enableSorting: false,
        meta: { label: 'Hora', hideable: false },
        header: 'Hora',
        cell: ({ row }) => (
          <span className="font-mono text-xs font-semibold text-slate-700 tabular-nums">
            {formatLimaHHMM(row.original.occurredAt)}
          </span>
        ),
      },
      {
        id: 'detail',
        enableSorting: false,
        meta: { label: 'Movimiento', hideable: false, cellClassName: 'whitespace-normal' },
        header: 'Movimiento',
        cell: ({ row }) => {
          const item = row.original;
          const isIn = item.direction === 'in';
          return (
            <Link
              href={item.href}
              className="flex items-center gap-3 transition-colors hover:text-primary"
            >
              <span
                className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full ${
                  isIn ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                }`}
              >
                {isIn ? (
                  <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">
                  <span className="font-semibold">{item.actorName}</span>{' '}
                  <span>{DASHBOARD_MOVEMENT_ACTION_LABELS[item.action]}</span>
                </p>
                <p className="truncate text-xs text-slate-600">
                  {item.methodLabel} · {item.accountName} · {item.summary}
                </p>
              </div>
            </Link>
          );
        },
      },
      {
        id: 'amount',
        accessorKey: 'amount',
        enableSorting: false,
        meta: { label: 'Monto', align: 'right', hideable: false },
        header: 'Monto',
        cell: ({ row }) => {
          const item = row.original;
          const isIn = item.direction === 'in';
          return (
            <span
              className={`font-mono text-sm font-bold tabular-nums ${
                isIn ? 'text-emerald-800' : 'text-rose-800'
              }`}
            >
              {isIn ? '+' : '-'} {formatMoney(item.currency, item.amount)}
            </span>
          );
        },
      },
    ],
    [],
  );

  function handleRefresh() {
    void Promise.all([summaryQuery.refetch(), movementsQuery.refetch()]);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-slate-700">{me.organizationName}</p>
            <Badge variant="info">{ROLE_LABELS[me.role]}</Badge>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            {UI_COPY.dashboard.title}
          </h1>
          <p className="mt-1 text-sm text-slate-700">{UI_COPY.dashboard.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {data ? (
            <div
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-800"
              data-testid="dashboard-as-of"
            >
              <Clock3 className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <span>
                {formatLimaBusinessDate(data.businessDate)} · {UI_COPY.dashboard.asOfPrefix}{' '}
                <strong className="tabular-nums">{formatLimaHHMM(data.asOf)}</strong>
              </span>
            </div>
          ) : null}

          <Button
            type="button"
            variant="outline"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="min-h-11"
          >
            <RefreshCw
              className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {isRefreshing ? UI_COPY.dashboard.refreshingButton : UI_COPY.dashboard.refreshButton}
            </span>
          </Button>
        </div>
      </div>

      {me.role === 'accountant' ? (
        <Alert variant="info">
          <Info className="h-4 w-4" aria-hidden="true" />
          <span>{UI_COPY.dashboard.readOnlyBanner}</span>
        </Alert>
      ) : null}

      {summaryQuery.isError ? (
        <Alert variant="destructive">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{UI_COPY.dashboard.loadError}</span>
            <Button type="button" variant="outline" onClick={handleRefresh} className="min-h-11">
              {UI_COPY.home.retryButton}
            </Button>
          </div>
        </Alert>
      ) : null}

      {summaryQuery.isPending && !data ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[1, 2, 3, 4, 5].map((item) => (
            <Card key={item} className="animate-pulse">
              <CardHeader>
                <div className="h-5 w-28 rounded bg-slate-200" />
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="h-8 w-36 rounded bg-slate-200" />
                <div className="h-4 w-48 rounded bg-slate-200" />
                <div className="h-11 w-full rounded bg-slate-200" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : data ? (
        <section
          aria-label={UI_COPY.dashboard.title}
          className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
          data-testid="dashboard-cards-grid"
        >
          {/* 1. Caja */}
          <Card className="flex flex-col justify-between" data-testid="dashboard-card-cash">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
                  <Wallet className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                  <span>{UI_COPY.dashboard.cashCardTitle}</span>
                </CardTitle>
                <Badge
                  variant={
                    data.cash.status === 'open'
                      ? 'success'
                      : data.cash.status === 'closed'
                        ? 'neutral'
                        : 'warning'
                  }
                >
                  {data.cash.status === 'open'
                    ? 'Abierta'
                    : data.cash.status === 'closed'
                      ? 'Cerrada'
                      : 'Sin caja'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div>
                <p className="text-right text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
                  {data.cash.amountPen !== null
                    ? formatMoney('PEN', data.cash.amountPen)
                    : data.cash.amountUsd !== null
                      ? formatMoney('USD', data.cash.amountUsd)
                      : UI_COPY.dashboard.noRecordsLabel}
                </p>
                {data.cash.amountPen !== null && data.cash.amountUsd !== null ? (
                  <p className="mt-1 text-right text-sm font-semibold text-slate-700 tabular-nums">
                    + {formatMoney('USD', data.cash.amountUsd)}
                  </p>
                ) : null}
                <p className="mt-2 text-sm text-slate-700">
                  {data.cash.status === 'open' && data.cash.openedAt
                    ? `${UI_COPY.dashboard.cashOpenedPrefix} ${formatLimaHHMM(data.cash.openedAt)}`
                    : data.cash.status === 'closed'
                      ? `${UI_COPY.dashboard.cashClosedStatus} · ${data.cash.accountName ?? 'Caja'}`
                      : UI_COPY.dashboard.cashNoBoxStatus}
                </p>
              </div>

              <Link
                href={data.cash.hasCashBox ? '/caja' : '/configuracion/cuentas'}
                className="inline-flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span>
                  {data.cash.status === 'open'
                    ? UI_COPY.dashboard.cashCloseAction
                    : data.cash.hasCashBox
                      ? UI_COPY.dashboard.cashOpenAction
                      : UI_COPY.dashboard.cashSetupAction}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          {/* 2. Bancos */}
          <Card className="flex flex-col justify-between" data-testid="dashboard-card-banks">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
                <Building2 className="h-5 w-5 text-sky-700" aria-hidden="true" />
                <span>{UI_COPY.dashboard.banksCardTitle}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div>
                <p className="text-right text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
                  {!data.banks.hasAccounts
                    ? UI_COPY.dashboard.noRecordsLabel
                    : data.banks.totalPen !== null
                      ? formatMoney('PEN', data.banks.totalPen)
                      : data.banks.totalUsd !== null
                        ? formatMoney('USD', data.banks.totalUsd)
                        : UI_COPY.dashboard.noRecordsLabel}
                </p>
                {data.banks.totalPen !== null && data.banks.totalUsd !== null ? (
                  <p className="mt-1 text-right text-sm font-semibold text-slate-700 tabular-nums">
                    + {formatMoney('USD', data.banks.totalUsd)}
                  </p>
                ) : null}

                {data.banks.accounts.length > 0 ? (
                  <ul className="mt-3 space-y-1.5 border-t border-slate-200 pt-2.5 text-sm">
                    {data.banks.accounts.map((account) => (
                      <li
                        key={account.id}
                        className="flex items-center justify-between gap-2 text-slate-800"
                      >
                        <span className="truncate">
                          {account.name}{' '}
                          <span className="text-slate-600">
                            ({ACCOUNT_KIND_LABELS[account.kind]})
                          </span>
                        </span>
                        <span className="shrink-0 font-semibold text-slate-900 tabular-nums">
                          {formatMoney(account.currency, account.balance)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-sm text-slate-700">
                    {UI_COPY.dashboard.banksEmptyDetail}
                  </p>
                )}
              </div>

              <Link
                href={data.banks.hasAccounts ? '/movimientos' : '/configuracion/cuentas'}
                className="inline-flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span>
                  {data.banks.hasAccounts
                    ? UI_COPY.dashboard.banksAction
                    : UI_COPY.dashboard.banksSetupAction}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          {/* 3. Me deben */}
          <Card className="flex flex-col justify-between" data-testid="dashboard-card-receivables">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
                <Receipt className="h-5 w-5 text-amber-700" aria-hidden="true" />
                <span>{UI_COPY.dashboard.receivablesCardTitle}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div>
                <p className="text-right text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
                  {data.receivables.totalPen !== null
                    ? formatMoney('PEN', data.receivables.totalPen)
                    : UI_COPY.dashboard.noRecordsLabel}
                </p>
                <p className="mt-2 text-sm text-slate-700">
                  {pluralize(
                    data.receivables.pendingCount,
                    UI_COPY.dashboard.receivablesPendingSingular,
                    UI_COPY.dashboard.receivablesPendingPlural,
                  )}
                  {data.receivables.overdueCount > 0 ? (
                    <span className="font-semibold text-rose-800">
                      {' · '}
                      {pluralize(
                        data.receivables.overdueCount,
                        UI_COPY.dashboard.receivablesOverdueSingular,
                        UI_COPY.dashboard.receivablesOverduePlural,
                      )}
                    </span>
                  ) : null}
                </p>
              </div>

              <Link
                href="/por-cobrar"
                className="inline-flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span>{UI_COPY.dashboard.receivablesAction}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          {/* 4. Debo */}
          <Card className="flex flex-col justify-between" data-testid="dashboard-card-payables">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
                <CreditCard className="h-5 w-5 text-rose-700" aria-hidden="true" />
                <span>{UI_COPY.dashboard.payablesCardTitle}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div>
                <p className="text-right text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
                  {data.payables.totalPen !== null
                    ? formatMoney('PEN', data.payables.totalPen)
                    : UI_COPY.dashboard.noRecordsLabel}
                </p>
                <p className="mt-2 text-sm text-slate-700">
                  {pluralize(
                    data.payables.pendingCount,
                    UI_COPY.dashboard.payablesPendingSingular,
                    UI_COPY.dashboard.payablesPendingPlural,
                  )}
                  {data.payables.dueTomorrowCount > 0 ? (
                    <span className="font-semibold text-amber-800">
                      {' · '}
                      {pluralize(
                        data.payables.dueTomorrowCount,
                        UI_COPY.dashboard.payablesDueTomorrowSingular,
                        UI_COPY.dashboard.payablesDueTomorrowPlural,
                      )}
                    </span>
                  ) : null}
                  {data.payables.overdueCount > 0 ? (
                    <span className="font-semibold text-rose-800">
                      {' · '}
                      {pluralize(
                        data.payables.overdueCount,
                        UI_COPY.dashboard.payablesOverdueSingular,
                        UI_COPY.dashboard.payablesOverduePlural,
                      )}
                    </span>
                  ) : null}
                </p>
              </div>

              <Link
                href="/por-pagar"
                className="inline-flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span>{UI_COPY.dashboard.payablesAction}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>

          {/* 5. Ventas de hoy */}
          <Card className="flex flex-col justify-between" data-testid="dashboard-card-sales-today">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-lg font-bold text-slate-900">
                <ShoppingBag className="h-5 w-5 text-primary" aria-hidden="true" />
                <span>{UI_COPY.dashboard.salesTodayCardTitle}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-4">
              <div>
                <p className="text-right text-2xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-3xl">
                  {data.salesToday.totalPen !== null
                    ? formatMoney('PEN', data.salesToday.totalPen)
                    : UI_COPY.dashboard.noRecordsLabel}
                </p>
                <p className="mt-2 text-sm text-slate-700">
                  {pluralize(
                    data.salesToday.count,
                    UI_COPY.dashboard.salesTodaySingular,
                    UI_COPY.dashboard.salesTodayPlural,
                  )}
                </p>
              </div>

              <Link
                href="/ventas"
                className="inline-flex min-h-11 w-full items-center justify-between rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span>{UI_COPY.dashboard.salesTodayAction}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>
        </section>
      ) : null}

      {/* Resumen de movimientos (feed plano y humano) */}
      <section aria-labelledby="dashboard-movements-heading" className="space-y-3">
        <div>
          <h2
            id="dashboard-movements-heading"
            className="text-xl font-bold tracking-tight text-slate-900"
          >
            {UI_COPY.dashboard.movementsTitle}
          </h2>
          <p className="text-sm text-slate-700">{UI_COPY.dashboard.movementsSubtitle}</p>
        </div>

        <DataTable
          tableId="dashboard-movements"
          columns={movementColumns}
          data={movementItems}
          getRowId={(row) => row.id}
          getRowTestId={() => 'dashboard-movement-row'}
          manualPagination
          page={movementsPage}
          pageSize={movementsPageSize}
          totalCount={movementsTotalCount}
          onPageChange={setMovementsPage}
          onPageSizeChange={(nextSize) => {
            setMovementsPageSize(nextSize);
            setMovementsPage(1);
          }}
          isLoading={movementsQuery.isPending}
          isFetching={movementsQuery.isFetching}
          toolbarLeft={
            <span className="text-xs font-semibold text-slate-700 tabular-nums">
              {movementsTotalCount} {movementsTotalCount === 1 ? 'movimiento' : 'movimientos'}
            </span>
          }
          emptyTitle={UI_COPY.dashboard.movementsEmptyTitle}
          emptyDescription={UI_COPY.dashboard.movementsEmptyDescription}
          labels={UI_COPY.dataTable}
          renderMobileCard={(item) => {
            const isIn = item.direction === 'in';
            return (
              <Link
                href={item.href}
                className="flex min-h-11 flex-col gap-1.5"
                data-testid="dashboard-movement-row"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span
                      className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full ${
                        isIn ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {isIn ? (
                        <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">
                        <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                          {formatLimaHHMM(item.occurredAt)}
                        </span>{' '}
                        · <span className="font-semibold">{item.actorName}</span>{' '}
                        <span>{DASHBOARD_MOVEMENT_ACTION_LABELS[item.action]}</span>
                      </p>
                      <p className="truncate text-xs text-slate-600">
                        {item.methodLabel} · {item.accountName} · {item.summary}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-sm font-bold tabular-nums ${
                      isIn ? 'text-emerald-800' : 'text-rose-800'
                    }`}
                  >
                    {isIn ? '+' : '-'} {formatMoney(item.currency, item.amount)}
                  </span>
                </div>
              </Link>
            );
          }}
        />
      </section>
    </div>
  );
}
