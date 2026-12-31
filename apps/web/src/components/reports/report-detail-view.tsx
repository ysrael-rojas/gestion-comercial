'use client';

import { AGING_BUCKET_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { type ReportType, resolveReportDateRange } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
} from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, FileSpreadsheet, FileText, Lock, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { fetchReport, type MeResponse, type ReportData } from '../../lib/api';
import { canAccessReports, getDefaultHomeRoute } from '../app-shell';
import { DateShortcutBar, type ReportDateSelection } from './date-shortcut-bar';
import { getReportCatalogItem } from './report-catalog';
import { useReportExport } from './use-report-export';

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

function formatLimaDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function SummaryMetricCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'default' | 'positive' | 'warning' | 'danger';
}) {
  const valueClass =
    tone === 'positive'
      ? 'text-emerald-700'
      : tone === 'warning'
        ? 'text-amber-700'
        : tone === 'danger'
          ? 'text-destructive'
          : 'text-foreground';

  return (
    <Card>
      <CardContent className="space-y-1 pt-5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className={`font-mono text-2xl font-bold tabular-nums ${valueClass}`}>{value}</p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

function ReportEmptyBanner() {
  return (
    <Card data-testid="report-empty-state">
      <CardContent className="space-y-1.5 py-8 text-center">
        <p className="text-base font-semibold text-foreground">{UI_COPY.reports.emptyTitle}</p>
        <p className="text-sm text-muted-foreground">{UI_COPY.reports.emptyDescription}</p>
      </CardContent>
    </Card>
  );
}

function parseSortableMoney(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function ReportBody({ report }: { report: ReportData }) {
  switch (report.reportType) {
    case 'cash-today':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Entradas de caja"
              value={formatMoney('PEN', report.totalInPen)}
              tone="positive"
            />
            <SummaryMetricCard
              label="Salidas de caja"
              value={formatMoney('PEN', report.totalOutPen)}
            />
            <SummaryMetricCard
              label="Saldo en caja al corte (PEN)"
              value={
                report.closingBalancePen !== null
                  ? formatMoney('PEN', report.closingBalancePen)
                  : 'Sin registros'
              }
            />
          </div>
          {report.hasUsdActivity ? (
            <div className="grid gap-4 sm:grid-cols-3">
              <SummaryMetricCard
                label="Entradas de caja (USD)"
                value={formatMoney('USD', report.totalInUsd)}
                tone="positive"
              />
              <SummaryMetricCard
                label="Salidas de caja (USD)"
                value={formatMoney('USD', report.totalOutUsd)}
              />
              <SummaryMetricCard
                label="Saldo en caja al corte (USD)"
                value={
                  report.closingBalanceUsd !== null
                    ? formatMoney('USD', report.closingBalanceUsd)
                    : 'Sin registros'
                }
              />
            </div>
          ) : null}

          {!report.hasData ? (
            <ReportEmptyBanner />
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Sesiones de caja</CardTitle>
                </CardHeader>
                <CardContent>
                  {report.sessions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No hubo sesiones de caja abiertas o cerradas en estas fechas.
                    </p>
                  ) : (
                    <DataTable
                      tableId="report-cash-today-sessions"
                      columns={[
                        {
                          id: 'accountName',
                          accessorKey: 'accountName',
                          meta: { label: 'Caja', hideable: false, cellClassName: 'font-medium' },
                          header: 'Caja',
                        },
                        {
                          id: 'status',
                          accessorKey: 'status',
                          meta: { label: 'Estado' },
                          header: 'Estado',
                          cell: ({ row }) => (
                            <Badge variant={row.original.status === 'open' ? 'info' : 'neutral'}>
                              {row.original.status === 'open' ? 'Abierta' : 'Cerrada'}
                            </Badge>
                          ),
                        },
                        {
                          id: 'openingAmount',
                          accessorFn: (row) => parseSortableMoney(row.openingAmount),
                          meta: {
                            label: 'Apertura',
                            align: 'right',
                            cellClassName: 'font-mono tabular-nums',
                          },
                          header: 'Apertura',
                          cell: ({ row }) =>
                            formatMoney(row.original.currency, row.original.openingAmount),
                        },
                        {
                          id: 'expectedAmount',
                          accessorFn: (row) => parseSortableMoney(row.expectedAmount),
                          meta: {
                            label: 'La caja debería tener',
                            align: 'right',
                            cellClassName: 'font-mono tabular-nums',
                          },
                          header: 'La caja debería tener',
                          cell: ({ row }) =>
                            formatMoney(row.original.currency, row.original.expectedAmount),
                        },
                        {
                          id: 'countedAmount',
                          accessorFn: (row) => parseSortableMoney(row.countedAmount),
                          meta: {
                            label: 'Conté',
                            align: 'right',
                            cellClassName: 'font-mono tabular-nums',
                          },
                          header: 'Conté',
                          cell: ({ row }) =>
                            row.original.countedAmount
                              ? formatMoney(row.original.currency, row.original.countedAmount)
                              : '—',
                        },
                        {
                          id: 'differenceAmount',
                          accessorFn: (row) => parseSortableMoney(row.differenceAmount),
                          meta: {
                            label: 'Diferencia',
                            align: 'right',
                            cellClassName: 'font-mono tabular-nums',
                          },
                          header: 'Diferencia',
                          cell: ({ row }) =>
                            row.original.differenceAmount
                              ? formatMoney(row.original.currency, row.original.differenceAmount)
                              : '—',
                        },
                      ]}
                      data={report.sessions}
                      getRowId={(s) => s.id}
                      defaultPageSize={10}
                      emptyTitle="Sin sesiones registradas"
                      labels={UI_COPY.dataTable}
                      renderMobileCard={(s) => (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{s.accountName}</span>
                            <Badge variant={s.status === 'open' ? 'info' : 'neutral'}>
                              {s.status === 'open' ? 'Abierta' : 'Cerrada'}
                            </Badge>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <span className="text-muted-foreground">Apertura: </span>
                              <span className="font-mono font-semibold tabular-nums">
                                {formatMoney(s.currency, s.openingAmount)}
                              </span>
                            </div>
                            <div>
                              <span className="text-muted-foreground">Debería tener: </span>
                              <span className="font-mono font-semibold tabular-nums">
                                {formatMoney(s.currency, s.expectedAmount)}
                              </span>
                            </div>
                            {s.countedAmount ? (
                              <div>
                                <span className="text-muted-foreground">Conté: </span>
                                <span className="font-mono font-semibold tabular-nums">
                                  {formatMoney(s.currency, s.countedAmount)}
                                </span>
                              </div>
                            ) : null}
                            {s.differenceAmount ? (
                              <div>
                                <span className="text-muted-foreground">Diferencia: </span>
                                <span className="font-mono font-semibold tabular-nums">
                                  {formatMoney(s.currency, s.differenceAmount)}
                                </span>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      )}
                    />
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">Movimientos de caja</CardTitle>
                </CardHeader>
                <CardContent>
                  {report.movements.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      Sin movimientos en caja durante este periodo.
                    </p>
                  ) : (
                    <DataTable
                      tableId="report-cash-today-movements"
                      columns={[
                        {
                          id: 'businessDate',
                          accessorKey: 'businessDate',
                          meta: {
                            label: 'Fecha',
                            cellClassName: 'font-mono text-xs tabular-nums',
                          },
                          header: 'Fecha',
                        },
                        {
                          id: 'directionLabel',
                          accessorKey: 'directionLabel',
                          meta: { label: 'Tipo' },
                          header: 'Tipo',
                        },
                        {
                          id: 'methodLabel',
                          accessorKey: 'methodLabel',
                          meta: { label: 'Medio' },
                          header: 'Medio',
                        },
                        {
                          id: 'actorName',
                          accessorKey: 'actorName',
                          meta: { label: 'Registrado por' },
                          header: 'Registrado por',
                        },
                        {
                          id: 'description',
                          accessorKey: 'description',
                          meta: { label: 'Detalle', hideable: false },
                          header: 'Detalle',
                        },
                        {
                          id: 'amount',
                          accessorFn: (row) => parseSortableMoney(row.amount),
                          meta: {
                            label: 'Monto',
                            align: 'right',
                            hideable: false,
                            cellClassName: 'font-mono font-semibold tabular-nums',
                          },
                          header: 'Monto',
                          cell: ({ row }) =>
                            formatMoney(row.original.currency, row.original.amount),
                        },
                      ]}
                      data={report.movements}
                      getRowId={(m) => m.id}
                      defaultPageSize={25}
                      emptyTitle="Sin movimientos en caja"
                      labels={UI_COPY.dataTable}
                      renderMobileCard={(m) => (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {m.description}
                            </span>
                            <span className="font-mono text-sm font-bold tabular-nums">
                              {m.direction === 'out' ? '-' : '+'}
                              {formatMoney(m.currency, m.amount)}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {m.businessDate} · {m.actorName} · {m.methodLabel}
                          </p>
                        </div>
                      )}
                    />
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      );

    case 'cash-flow':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Entradas en soles"
              value={formatMoney('PEN', report.totalInPen)}
              tone="positive"
            />
            <SummaryMetricCard
              label="Salidas en soles"
              value={formatMoney('PEN', report.totalOutPen)}
            />
            <SummaryMetricCard
              label="Flujo neto en soles"
              value={formatMoney('PEN', report.netFlowPen)}
            />
          </div>

          {!report.hasData ? (
            <ReportEmptyBanner />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Movimientos por cuenta</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  tableId="report-cash-flow"
                  columns={[
                    {
                      id: 'accountName',
                      accessorKey: 'accountName',
                      meta: { label: 'Cuenta', hideable: false, cellClassName: 'font-medium' },
                      header: 'Cuenta',
                    },
                    {
                      id: 'kindLabel',
                      accessorKey: 'kindLabel',
                      meta: { label: 'Tipo' },
                      header: 'Tipo',
                    },
                    {
                      id: 'openingPeriodBalance',
                      accessorFn: (row) => parseSortableMoney(row.openingPeriodBalance),
                      meta: {
                        label: 'Inicio',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: 'Inicio',
                      cell: ({ row }) =>
                        formatMoney(row.original.currency, row.original.openingPeriodBalance),
                    },
                    {
                      id: 'totalIn',
                      accessorFn: (row) => parseSortableMoney(row.totalIn),
                      meta: {
                        label: 'Entradas',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: 'Entradas',
                      cell: ({ row }) => formatMoney(row.original.currency, row.original.totalIn),
                    },
                    {
                      id: 'totalOut',
                      accessorFn: (row) => parseSortableMoney(row.totalOut),
                      meta: {
                        label: 'Salidas',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: 'Salidas',
                      cell: ({ row }) => formatMoney(row.original.currency, row.original.totalOut),
                    },
                    {
                      id: 'netFlow',
                      accessorFn: (row) => parseSortableMoney(row.netFlow),
                      meta: {
                        label: 'Flujo neto',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: 'Flujo neto',
                      cell: ({ row }) => formatMoney(row.original.currency, row.original.netFlow),
                    },
                    {
                      id: 'closingPeriodBalance',
                      accessorFn: (row) => parseSortableMoney(row.closingPeriodBalance),
                      meta: {
                        label: 'Saldo al cierre',
                        align: 'right',
                        hideable: false,
                        cellClassName: 'font-mono font-bold tabular-nums',
                      },
                      header: 'Saldo al cierre',
                      cell: ({ row }) =>
                        formatMoney(row.original.currency, row.original.closingPeriodBalance),
                    },
                  ]}
                  data={report.accounts}
                  getRowId={(acc) => acc.accountId}
                  defaultPageSize={25}
                  emptyTitle="Sin cuentas en el periodo"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={(acc) => (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{acc.accountName}</span>
                        <Badge variant="neutral">{acc.kindLabel}</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-xs">
                        <div>
                          Inicio:{' '}
                          <span className="font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.openingPeriodBalance)}
                          </span>
                        </div>
                        <div>
                          Cierre:{' '}
                          <span className="font-mono font-bold tabular-nums">
                            {formatMoney(acc.currency, acc.closingPeriodBalance)}
                          </span>
                        </div>
                        <div>
                          Entró:{' '}
                          <span className="font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.totalIn)}
                          </span>
                        </div>
                        <div>
                          Salió:{' '}
                          <span className="font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.totalOut)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                />
              </CardContent>
            </Card>
          )}
        </div>
      );

    case 'receivables-aging':
    case 'payables-aging': {
      const partyLabel = report.reportType === 'receivables-aging' ? 'Cliente' : 'Proveedor';
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Total pendiente"
              value={formatMoney('PEN', report.totalPendingPen)}
              hint={`Corte al ${report.asOfDate}`}
            />
            <SummaryMetricCard
              label="Por vencer"
              value={formatMoney('PEN', report.currentPen)}
              tone="positive"
            />
            <SummaryMetricCard
              label="Vencido"
              value={formatMoney('PEN', report.overduePen)}
              hint={`${report.overdueCount} cuotas vencidas`}
              tone={report.overdueCount > 0 ? 'danger' : 'default'}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {report.buckets.map((bucket) => (
              <Card key={bucket.bucket}>
                <CardContent className="space-y-1 pt-4">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {AGING_BUCKET_LABELS[bucket.bucket]}
                  </p>
                  <p className="font-mono text-lg font-bold tabular-nums text-foreground">
                    {formatMoney('PEN', bucket.amountPen)}
                  </p>
                  <p className="text-xs text-muted-foreground">{bucket.count} cuotas</p>
                </CardContent>
              </Card>
            ))}
          </div>

          {!report.hasData ? (
            <ReportEmptyBanner />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Pendiente por {partyLabel.toLowerCase()}</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  tableId={`report-${report.reportType}`}
                  columns={[
                    {
                      id: 'partyName',
                      accessorKey: 'partyName',
                      meta: { label: partyLabel, hideable: false, cellClassName: 'font-medium' },
                      header: partyLabel,
                      cell: ({ row }) => (
                        <div>
                          <div>{row.original.partyName}</div>
                          <div className="font-mono text-xs text-muted-foreground tabular-nums">
                            {row.original.documentLabel} {row.original.documentNumber}
                          </div>
                        </div>
                      ),
                    },
                    {
                      id: 'currentPen',
                      accessorFn: (row) => parseSortableMoney(row.currentPen),
                      meta: {
                        label: 'Por vencer',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: 'Por vencer',
                      cell: ({ row }) => formatMoney('PEN', row.original.currentPen),
                    },
                    {
                      id: 'bucket0To30Pen',
                      accessorFn: (row) => parseSortableMoney(row.bucket0To30Pen),
                      meta: {
                        label: '0-30 d',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: '0-30 d',
                      cell: ({ row }) => formatMoney('PEN', row.original.bucket0To30Pen),
                    },
                    {
                      id: 'bucket31To60Pen',
                      accessorFn: (row) => parseSortableMoney(row.bucket31To60Pen),
                      meta: {
                        label: '31-60 d',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: '31-60 d',
                      cell: ({ row }) => formatMoney('PEN', row.original.bucket31To60Pen),
                    },
                    {
                      id: 'bucket61To90Pen',
                      accessorFn: (row) => parseSortableMoney(row.bucket61To90Pen),
                      meta: {
                        label: '61-90 d',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: '61-90 d',
                      cell: ({ row }) => formatMoney('PEN', row.original.bucket61To90Pen),
                    },
                    {
                      id: 'bucket90PlusPen',
                      accessorFn: (row) => parseSortableMoney(row.bucket90PlusPen),
                      meta: {
                        label: '90+ d',
                        align: 'right',
                        cellClassName: 'font-mono tabular-nums',
                      },
                      header: '90+ d',
                      cell: ({ row }) => formatMoney('PEN', row.original.bucket90PlusPen),
                    },
                    {
                      id: 'totalPendingPen',
                      accessorFn: (row) => parseSortableMoney(row.totalPendingPen),
                      meta: {
                        label: 'Total',
                        align: 'right',
                        hideable: false,
                        cellClassName: 'font-mono font-bold tabular-nums',
                      },
                      header: 'Total',
                      cell: ({ row }) => formatMoney('PEN', row.original.totalPendingPen),
                    },
                  ]}
                  data={report.byParty}
                  getRowId={(p) => p.partyId}
                  defaultPageSize={25}
                  emptyTitle="Sin saldos pendientes"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={(p) => (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{p.partyName}</span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', p.totalPendingPen)}
                        </span>
                      </div>
                      <p className="font-mono text-xs text-muted-foreground tabular-nums">
                        {p.documentLabel} {p.documentNumber} · Vencido:{' '}
                        {formatMoney('PEN', p.overduePen)}
                      </p>
                    </div>
                  )}
                />
              </CardContent>
            </Card>
          )}
        </div>
      );
    }

    case 'sales-period':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Total vendido"
              value={formatMoney('PEN', report.totalPen)}
              hint={`${report.salesCount} comprobantes`}
            />
            <SummaryMetricCard
              label="Cobrado"
              value={formatMoney('PEN', report.collectedPen)}
              tone="positive"
            />
            <SummaryMetricCard label="Por cobrar" value={formatMoney('PEN', report.pendingPen)} />
          </div>

          {!report.hasData ? (
            <ReportEmptyBanner />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Detalle de comprobantes</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  tableId="report-sales-period"
                  columns={[
                    {
                      id: 'issueDate',
                      accessorKey: 'issueDate',
                      meta: { label: 'Fecha', cellClassName: 'font-mono text-xs tabular-nums' },
                      header: 'Fecha',
                    },
                    {
                      id: 'voucherLabel',
                      accessorKey: 'voucherLabel',
                      meta: {
                        label: 'Comprobante',
                        hideable: false,
                        cellClassName: 'font-mono font-medium tabular-nums',
                      },
                      header: 'Comprobante',
                    },
                    {
                      id: 'customerName',
                      accessorKey: 'customerName',
                      meta: { label: 'Cliente' },
                      header: 'Cliente',
                    },
                    {
                      id: 'paymentStatusLabel',
                      accessorKey: 'paymentStatusLabel',
                      meta: { label: 'Cobro' },
                      header: 'Cobro',
                      cell: ({ row }) => (
                        <Badge variant="neutral">{row.original.paymentStatusLabel}</Badge>
                      ),
                    },
                    {
                      id: 'sellerName',
                      accessorKey: 'sellerName',
                      meta: { label: 'Registrado por' },
                      header: 'Registrado por',
                    },
                    {
                      id: 'totalPen',
                      accessorFn: (row) => parseSortableMoney(row.totalPen),
                      meta: {
                        label: 'Total (S/)',
                        align: 'right',
                        hideable: false,
                        cellClassName: 'font-mono font-bold tabular-nums',
                      },
                      header: 'Total (S/)',
                      cell: ({ row }) => formatMoney('PEN', row.original.totalPen),
                    },
                  ]}
                  data={report.items}
                  getRowId={(item) => item.saleId}
                  defaultPageSize={25}
                  emptyTitle="Sin comprobantes en el periodo"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={(item) => (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {item.voucherLabel}
                        </span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', item.totalPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.issueDate} · {item.customerName} · {item.paymentStatusLabel}
                      </p>
                    </div>
                  )}
                />
              </CardContent>
            </Card>
          )}
        </div>
      );

    case 'purchases-period':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Total comprado"
              value={formatMoney('PEN', report.totalPen)}
              hint={`${report.purchasesCount} comprobantes`}
            />
            <SummaryMetricCard
              label="IGV válido para descontar"
              value={formatMoney('PEN', report.deductibleIgvPen)}
              tone="positive"
            />
            <SummaryMetricCard label="Por pagar" value={formatMoney('PEN', report.pendingPen)} />
          </div>

          {!report.hasData ? (
            <ReportEmptyBanner />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Detalle de compras</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  tableId="report-purchases-period"
                  columns={[
                    {
                      id: 'issueDate',
                      accessorKey: 'issueDate',
                      meta: { label: 'Fecha', cellClassName: 'font-mono text-xs tabular-nums' },
                      header: 'Fecha',
                    },
                    {
                      id: 'voucherLabel',
                      accessorKey: 'voucherLabel',
                      meta: {
                        label: 'Comprobante',
                        hideable: false,
                        cellClassName: 'font-mono font-medium tabular-nums',
                      },
                      header: 'Comprobante',
                    },
                    {
                      id: 'supplierName',
                      accessorKey: 'supplierName',
                      meta: { label: 'Proveedor' },
                      header: 'Proveedor',
                    },
                    {
                      id: 'deductibleIgvLabel',
                      accessorKey: 'deductibleIgvLabel',
                      meta: { label: 'Descuenta IGV' },
                      header: 'Descuenta IGV',
                      cell: ({ row }) => (
                        <Badge variant={row.original.isDeductibleIgv ? 'success' : 'neutral'}>
                          {row.original.deductibleIgvLabel}
                        </Badge>
                      ),
                    },
                    {
                      id: 'paymentStatusLabel',
                      accessorKey: 'paymentStatusLabel',
                      meta: { label: 'Pago' },
                      header: 'Pago',
                    },
                    {
                      id: 'totalPen',
                      accessorFn: (row) => parseSortableMoney(row.totalPen),
                      meta: {
                        label: 'Total (S/)',
                        align: 'right',
                        hideable: false,
                        cellClassName: 'font-mono font-bold tabular-nums',
                      },
                      header: 'Total (S/)',
                      cell: ({ row }) => formatMoney('PEN', row.original.totalPen),
                    },
                  ]}
                  data={report.items}
                  getRowId={(item) => item.purchaseId}
                  defaultPageSize={25}
                  emptyTitle="Sin compras en el periodo"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={(item) => (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {item.voucherLabel}
                        </span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', item.totalPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.issueDate} · {item.supplierName} · Descuenta IGV:{' '}
                        {item.deductibleIgvLabel}
                      </p>
                    </div>
                  )}
                />
              </CardContent>
            </Card>
          )}
        </div>
      );

    case 'igv-monthly':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="IGV de tus ventas"
              value={formatMoney('PEN', report.salesIgvPen)}
              hint={`${report.salesCount} comprobantes`}
            />
            <SummaryMetricCard
              label="IGV de compras válidas"
              value={formatMoney('PEN', report.purchasesValidIgvPen)}
              hint={`${report.deductiblePurchasesCount} comprobantes`}
              tone="positive"
            />
            <SummaryMetricCard
              label={report.status === 'in_favor' ? 'Saldo a favor' : 'IGV a pagar a SUNAT'}
              value={formatMoney(
                'PEN',
                report.status === 'in_favor' ? report.favorBalancePen : report.amountToPayPen,
              )}
              tone={report.status === 'in_favor' ? 'positive' : 'warning'}
            />
          </div>

          <Alert tone="info">
            Compras que no descuentan IGV en este periodo:{' '}
            <strong className="font-mono">
              {formatMoney('PEN', report.purchasesNonDeductibleIgvPen)}
            </strong>{' '}
            ({report.nonDeductiblePurchasesCount} comprobantes).
          </Alert>

          {!report.hasData ? (
            <ReportEmptyBanner />
          ) : (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Comprobantes incluidos</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  tableId="report-igv-monthly"
                  columns={[
                    {
                      id: 'kindLabel',
                      accessorKey: 'kindLabel',
                      meta: { label: 'Operación' },
                      header: 'Operación',
                    },
                    {
                      id: 'issueDate',
                      accessorKey: 'issueDate',
                      meta: { label: 'Fecha', cellClassName: 'font-mono text-xs tabular-nums' },
                      header: 'Fecha',
                    },
                    {
                      id: 'voucherLabel',
                      accessorKey: 'voucherLabel',
                      meta: {
                        label: 'Comprobante',
                        hideable: false,
                        cellClassName: 'font-mono font-medium tabular-nums',
                      },
                      header: 'Comprobante',
                    },
                    {
                      id: 'partyName',
                      accessorKey: 'partyName',
                      meta: { label: 'Cliente / Proveedor' },
                      header: 'Cliente / Proveedor',
                    },
                    {
                      id: 'appliesToBalanceLabel',
                      accessorKey: 'appliesToBalanceLabel',
                      meta: { label: 'Aplica al cálculo' },
                      header: 'Aplica al cálculo',
                    },
                    {
                      id: 'igvPen',
                      accessorFn: (row) => parseSortableMoney(row.igvPen),
                      meta: {
                        label: 'IGV (S/)',
                        align: 'right',
                        hideable: false,
                        cellClassName: 'font-mono font-bold tabular-nums',
                      },
                      header: 'IGV (S/)',
                      cell: ({ row }) => formatMoney('PEN', row.original.igvPen),
                    },
                  ]}
                  data={report.documents}
                  getRowId={(doc) =>
                    `${doc.kind}-${doc.issueDate}-${doc.voucherLabel}-${doc.partyDocument}`
                  }
                  defaultPageSize={25}
                  emptyTitle="Sin comprobantes incluidos"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={(doc) => (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {doc.kindLabel} · {doc.voucherLabel}
                        </span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', doc.igvPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {doc.issueDate} · {doc.partyName} · {doc.appliesToBalanceLabel}
                      </p>
                    </div>
                  )}
                />
              </CardContent>
            </Card>
          )}
        </div>
      );

    case 'rent-advance':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Ingresos netos del periodo"
              value={formatMoney('PEN', report.periodNetIncomePen)}
              hint={`${report.salesCount} ventas`}
            />
            <SummaryMetricCard
              label="Tasa aplicada"
              value={report.appliedRatePercent}
              hint={
                report.exceedsLimit
                  ? `Superó ${report.uitLimit} UIT en ${report.fiscalYear}`
                  : `Hasta ${report.uitLimit} UIT en ${report.fiscalYear}`
              }
            />
            <SummaryMetricCard
              label="Pago a cuenta estimado"
              value={formatMoney('PEN', report.advancePaymentPen)}
              tone="warning"
            />
          </div>

          <Card data-testid="rent-advance-uit-card">
            <CardHeader>
              <CardTitle className="text-lg">Cálculo con UIT vigente</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <span className="text-muted-foreground">Régimen tributario</span>
                <span className="font-semibold text-foreground">{report.taxRegimeLabel}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <span className="text-muted-foreground">UIT vigente aplicada</span>
                <span className="font-mono font-bold tabular-nums text-foreground">
                  {formatMoney('PEN', report.uitValuePen)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <span className="text-muted-foreground">Tope anual ({report.uitLimit} UIT)</span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {formatMoney('PEN', report.thresholdPen)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <span className="text-muted-foreground">
                  Ingresos netos acumulados {report.fiscalYear}
                </span>
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {formatMoney('PEN', report.annualNetIncomePen)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{report.uitLegalReference}</p>
              <Alert tone="info">{report.legalNote}</Alert>
            </CardContent>
          </Card>
        </div>
      );

    case 'income-statement':
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <SummaryMetricCard
              label="Ventas netas (sin IGV)"
              value={formatMoney('PEN', report.salesNetPen)}
              hint={`${report.salesCount} ventas`}
            />
            <SummaryMetricCard
              label="Compras netas (sin IGV)"
              value={formatMoney('PEN', report.purchasesNetPen)}
              hint={`${report.purchasesCount} compras`}
            />
            <SummaryMetricCard
              label="Resultado neto estimado"
              value={formatMoney('PEN', report.netResultPen)}
              tone={
                report.resultStatus === 'profit'
                  ? 'positive'
                  : report.resultStatus === 'loss'
                    ? 'danger'
                    : 'default'
              }
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Resumen de resultados</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between border-b border-border pb-2">
                <span>(+) Ventas netas del periodo</span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatMoney('PEN', report.salesNetPen)}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-border pb-2">
                <span>(-) Compras netas del periodo</span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatMoney('PEN', report.purchasesNetPen)}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-border pb-2 font-semibold">
                <span>(=) Margen bruto estimado</span>
                <span className="font-mono tabular-nums">
                  {formatMoney('PEN', report.grossMarginPen)}
                </span>
              </div>
              <div className="flex items-center justify-between border-b border-border pb-2">
                <span>(-) Gastos y salidas directas</span>
                <span className="font-mono font-semibold tabular-nums">
                  {formatMoney('PEN', report.operatingExpensesPen)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1 text-base font-bold">
                <span>(=) Resultado neto estimado</span>
                <span className="font-mono tabular-nums">
                  {formatMoney('PEN', report.netResultPen)}
                </span>
              </div>
            </CardContent>
          </Card>

          {report.expenseItems.length > 0 ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Gastos y salidas directas</CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  tableId="report-income-statement-expenses"
                  columns={[
                    {
                      id: 'businessDate',
                      accessorKey: 'businessDate',
                      meta: { label: 'Fecha', cellClassName: 'font-mono text-xs tabular-nums' },
                      header: 'Fecha',
                    },
                    {
                      id: 'accountName',
                      accessorKey: 'accountName',
                      meta: { label: 'Cuenta' },
                      header: 'Cuenta',
                    },
                    {
                      id: 'description',
                      accessorKey: 'description',
                      meta: { label: 'Descripción', hideable: false },
                      header: 'Descripción',
                    },
                    {
                      id: 'amountPen',
                      accessorFn: (row) => parseSortableMoney(row.amountPen),
                      meta: {
                        label: 'Monto (S/)',
                        align: 'right',
                        hideable: false,
                        cellClassName: 'font-mono font-bold tabular-nums',
                      },
                      header: 'Monto (S/)',
                      cell: ({ row }) => formatMoney('PEN', row.original.amountPen),
                    },
                  ]}
                  data={report.expenseItems}
                  getRowId={(e) => e.id}
                  defaultPageSize={25}
                  emptyTitle="Sin gastos registrados"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={(e) => (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{e.description}</span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', e.amountPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {e.businessDate} · {e.accountName}
                      </p>
                    </div>
                  )}
                />
              </CardContent>
            </Card>
          ) : null}
        </div>
      );
  }
}

interface ReportDetailViewProps {
  me: MeResponse;
  slug: ReportType;
}

export function ReportDetailView({ me, slug }: ReportDetailViewProps) {
  const allowed = canAccessReports(me.role);
  const readOnly = me.role === 'accountant';
  const searchParams = useSearchParams();
  const catalog = getReportCatalogItem(slug);
  const copy = UI_COPY.reports.cards[slug];

  const initialSelection = useMemo<ReportDateSelection>(() => {
    const presetParam = searchParams.get('preset');
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    if (
      presetParam === 'today' ||
      presetParam === 'yesterday' ||
      presetParam === 'this_month' ||
      presetParam === 'last_month'
    ) {
      const resolved = resolveReportDateRange({ preset: presetParam });
      return resolved;
    }
    if (presetParam === 'custom' && fromParam && toParam && fromParam <= toParam) {
      return { preset: 'custom', from: fromParam, to: toParam };
    }
    return resolveReportDateRange({ preset: catalog.defaultPreset });
  }, [catalog.defaultPreset, searchParams]);

  const [selection, setSelection] = useState<ReportDateSelection>(initialSelection);
  const { exportState, startExport, redownload } = useReportExport();

  function handleSelectionChange(next: ReportDateSelection) {
    if (next.preset === 'custom') {
      setSelection(next);
      return;
    }
    const resolved = resolveReportDateRange({ preset: next.preset });
    setSelection({
      preset: resolved.preset,
      from: resolved.from,
      to: resolved.to,
    });
  }

  const reportQuery = useQuery({
    queryKey: ['report', slug, selection.preset, selection.from, selection.to],
    enabled: allowed && (selection.preset !== 'custom' || selection.from <= selection.to),
    queryFn: () =>
      fetchReport(slug, {
        preset: selection.preset,
        from: selection.preset === 'custom' ? selection.from : undefined,
        to: selection.preset === 'custom' ? selection.to : undefined,
      }),
  });

  if (!allowed) {
    return (
      <Card data-testid="reports-access-denied" className="mx-auto max-w-xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <ShieldAlert className="h-5 w-5 text-destructive" aria-hidden="true" />
            <span>{UI_COPY.reports.accessDeniedTitle}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{UI_COPY.reports.accessDeniedDescription}</p>
          <Link
            href={getDefaultHomeRoute(me.role)}
            className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            {UI_COPY.reports.backHomeButton}
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6" data-testid={`report-detail-${slug}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <Link
            href="/reportes"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{UI_COPY.reports.backToReportsButton}</span>
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {copy.title}
          </h1>
          <p className="text-sm text-muted-foreground sm:text-base">{copy.question}</p>
          {reportQuery.data ? (
            <p className="text-xs text-muted-foreground">
              {reportQuery.data.organizationName} · RUC {reportQuery.data.organizationRuc} ·
              Actualizado {formatLimaDateTime(reportQuery.data.generatedAt)}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={catalog.primaryFormat === 'pdf' ? 'default' : 'outline'}
            disabled={exportState.phase === 'preparing'}
            data-testid="report-detail-pdf"
            onClick={() =>
              startExport({
                reportType: slug,
                format: 'pdf',
                preset: selection.preset,
                from: selection.from,
                to: selection.to,
              })
            }
            className="min-h-11 px-4 text-sm font-semibold"
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            <span>{UI_COPY.reports.pdfButton}</span>
          </Button>
          <Button
            type="button"
            variant={catalog.primaryFormat === 'xlsx' ? 'default' : 'outline'}
            disabled={exportState.phase === 'preparing'}
            data-testid="report-detail-xlsx"
            onClick={() =>
              startExport({
                reportType: slug,
                format: 'xlsx',
                preset: selection.preset,
                from: selection.from,
                to: selection.to,
              })
            }
            className="min-h-11 px-4 text-sm font-semibold"
          >
            <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
            <span>{UI_COPY.reports.excelButton}</span>
          </Button>
        </div>
      </div>

      {readOnly ? (
        <Alert tone="info" className="flex items-center gap-2">
          <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{UI_COPY.reports.readOnlyBanner}</span>
        </Alert>
      ) : null}

      <DateShortcutBar value={selection} onChange={handleSelectionChange} />

      {exportState.phase !== 'idle' ? (
        <Alert
          tone={
            exportState.phase === 'error'
              ? 'error'
              : exportState.phase === 'ready'
                ? 'success'
                : 'info'
          }
          data-testid="report-export-status"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <span>
            {exportState.message}
            {exportState.fileName ? ` (${exportState.fileName})` : ''}
          </span>
          {exportState.phase === 'ready' ? (
            <Button type="button" variant="outline" onClick={redownload} className="min-h-11">
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{UI_COPY.reports.exportManualDownloadButton}</span>
            </Button>
          ) : null}
        </Alert>
      ) : null}

      {reportQuery.isLoading ? (
        <Card aria-busy="true">
          <CardContent className="space-y-3 py-8">
            <div className="h-6 w-48 animate-pulse rounded bg-muted" />
            <div className="h-24 animate-pulse rounded bg-muted" />
          </CardContent>
        </Card>
      ) : reportQuery.error ? (
        <Alert tone="error" className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {reportQuery.error instanceof Error
              ? reportQuery.error.message
              : 'No pudimos cargar el reporte.'}
          </span>
          <Button type="button" variant="outline" onClick={() => reportQuery.refetch()}>
            Reintentar
          </Button>
        </Alert>
      ) : reportQuery.data ? (
        <ReportBody report={reportQuery.data} />
      ) : null}
    </div>
  );
}
