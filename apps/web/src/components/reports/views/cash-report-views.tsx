'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataTable,
} from '@gestion-comercial/ui-web';
import type { ColumnDef } from '@tanstack/react-table';
import { useCallback, useMemo } from 'react';
import type { ReportData } from '../../../lib/api';
import { formatMoney } from '../../../lib/format';
import { parseSortableMoney, ReportEmptyBanner, SummaryMetricCard } from './shared';

type CashTodayReport = Extract<ReportData, { reportType: 'cash-today' }>;
type CashFlowReport = Extract<ReportData, { reportType: 'cash-flow' }>;
type CashSessionRow = CashTodayReport['sessions'][number];
type CashMovementRow = CashTodayReport['movements'][number];
type CashFlowAccountRow = CashFlowReport['accounts'][number];

export function CashTodayReportView({ report }: { report: CashTodayReport }) {
  const sessionColumns = useMemo<ColumnDef<CashSessionRow>[]>(
    () => [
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
        meta: { label: 'Apertura', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Apertura',
        cell: ({ row }) => formatMoney(row.original.openingAmount, row.original.currency),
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
        cell: ({ row }) => formatMoney(row.original.expectedAmount, row.original.currency),
      },
      {
        id: 'countedAmount',
        accessorFn: (row) => parseSortableMoney(row.countedAmount),
        meta: { label: 'Conté', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Conté',
        cell: ({ row }) =>
          row.original.countedAmount
            ? formatMoney(row.original.countedAmount, row.original.currency)
            : '—',
      },
      {
        id: 'differenceAmount',
        accessorFn: (row) => parseSortableMoney(row.differenceAmount),
        meta: { label: 'Diferencia', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Diferencia',
        cell: ({ row }) =>
          row.original.differenceAmount
            ? formatMoney(row.original.differenceAmount, row.original.currency)
            : '—',
      },
    ],
    [],
  );

  const renderSessionMobileCard = useCallback(
    (s: CashSessionRow) => (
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
              {formatMoney(s.openingAmount, s.currency)}
            </span>
          </div>
          <div>
            <span className="text-muted-foreground">Debería tener: </span>
            <span className="font-mono font-semibold tabular-nums">
              {formatMoney(s.expectedAmount, s.currency)}
            </span>
          </div>
          {s.countedAmount ? (
            <div>
              <span className="text-muted-foreground">Conté: </span>
              <span className="font-mono font-semibold tabular-nums">
                {formatMoney(s.countedAmount, s.currency)}
              </span>
            </div>
          ) : null}
          {s.differenceAmount ? (
            <div>
              <span className="text-muted-foreground">Diferencia: </span>
              <span className="font-mono font-semibold tabular-nums">
                {formatMoney(s.differenceAmount, s.currency)}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    ),
    [],
  );

  const movementColumns = useMemo<ColumnDef<CashMovementRow>[]>(
    () => [
      {
        id: 'businessDate',
        accessorKey: 'businessDate',
        meta: { label: 'Fecha', cellClassName: 'font-mono text-xs tabular-nums' },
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
        cell: ({ row }) => formatMoney(row.original.amount, row.original.currency),
      },
    ],
    [],
  );

  const renderMovementMobileCard = useCallback(
    (m: CashMovementRow) => (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-foreground">{m.description}</span>
          <span className="font-mono text-sm font-bold tabular-nums">
            {m.direction === 'out' ? '-' : '+'}
            {formatMoney(m.amount, m.currency)}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {m.businessDate} · {m.actorName} · {m.methodLabel}
        </p>
      </div>
    ),
    [],
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Entradas de caja"
          value={formatMoney(report.totalInPen, 'PEN')}
          tone="positive"
        />
        <SummaryMetricCard label="Salidas de caja" value={formatMoney(report.totalOutPen, 'PEN')} />
        <SummaryMetricCard
          label="Saldo en caja al corte (PEN)"
          value={
            report.closingBalancePen !== null
              ? formatMoney(report.closingBalancePen, 'PEN')
              : 'Sin registros'
          }
        />
      </div>
      {report.hasUsdActivity ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <SummaryMetricCard
            label="Entradas de caja (USD)"
            value={formatMoney(report.totalInUsd, 'USD')}
            tone="positive"
          />
          <SummaryMetricCard
            label="Salidas de caja (USD)"
            value={formatMoney(report.totalOutUsd, 'USD')}
          />
          <SummaryMetricCard
            label="Saldo en caja al corte (USD)"
            value={
              report.closingBalanceUsd !== null
                ? formatMoney(report.closingBalanceUsd, 'USD')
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
                  columns={sessionColumns}
                  data={report.sessions}
                  getRowId={(s) => s.id}
                  defaultPageSize={10}
                  emptyTitle="Sin sesiones registradas"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={renderSessionMobileCard}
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
                  columns={movementColumns}
                  data={report.movements}
                  getRowId={(m) => m.id}
                  defaultPageSize={25}
                  emptyTitle="Sin movimientos en caja"
                  labels={UI_COPY.dataTable}
                  renderMobileCard={renderMovementMobileCard}
                />
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

export function CashFlowReportView({ report }: { report: CashFlowReport }) {
  const columns = useMemo<ColumnDef<CashFlowAccountRow>[]>(
    () => [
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
        meta: { label: 'Inicio', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Inicio',
        cell: ({ row }) => formatMoney(row.original.openingPeriodBalance, row.original.currency),
      },
      {
        id: 'totalIn',
        accessorFn: (row) => parseSortableMoney(row.totalIn),
        meta: { label: 'Entradas', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Entradas',
        cell: ({ row }) => formatMoney(row.original.totalIn, row.original.currency),
      },
      {
        id: 'totalOut',
        accessorFn: (row) => parseSortableMoney(row.totalOut),
        meta: { label: 'Salidas', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Salidas',
        cell: ({ row }) => formatMoney(row.original.totalOut, row.original.currency),
      },
      {
        id: 'netFlow',
        accessorFn: (row) => parseSortableMoney(row.netFlow),
        meta: { label: 'Flujo neto', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Flujo neto',
        cell: ({ row }) => formatMoney(row.original.netFlow, row.original.currency),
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
        cell: ({ row }) => formatMoney(row.original.closingPeriodBalance, row.original.currency),
      },
    ],
    [],
  );

  const renderMobileCard = useCallback(
    (acc: CashFlowAccountRow) => (
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">{acc.accountName}</span>
          <Badge variant="neutral">{acc.kindLabel}</Badge>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <div>
            Inicio:{' '}
            <span className="font-mono tabular-nums">
              {formatMoney(acc.openingPeriodBalance, acc.currency)}
            </span>
          </div>
          <div>
            Cierre:{' '}
            <span className="font-mono font-bold tabular-nums">
              {formatMoney(acc.closingPeriodBalance, acc.currency)}
            </span>
          </div>
          <div>
            Entró:{' '}
            <span className="font-mono tabular-nums">{formatMoney(acc.totalIn, acc.currency)}</span>
          </div>
          <div>
            Salió:{' '}
            <span className="font-mono tabular-nums">
              {formatMoney(acc.totalOut, acc.currency)}
            </span>
          </div>
        </div>
      </div>
    ),
    [],
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Entradas en soles"
          value={formatMoney(report.totalInPen, 'PEN')}
          tone="positive"
        />
        <SummaryMetricCard
          label="Salidas en soles"
          value={formatMoney(report.totalOutPen, 'PEN')}
        />
        <SummaryMetricCard
          label="Flujo neto en soles"
          value={formatMoney(report.netFlowPen, 'PEN')}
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
              columns={columns}
              data={report.accounts}
              getRowId={(acc) => acc.accountId}
              defaultPageSize={25}
              emptyTitle="Sin cuentas en el periodo"
              labels={UI_COPY.dataTable}
              renderMobileCard={renderMobileCard}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
