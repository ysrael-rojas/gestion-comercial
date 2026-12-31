'use client';

import { AGING_BUCKET_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Card, CardContent, CardHeader, CardTitle, DataTable } from '@gestion-comercial/ui-web';
import type { ColumnDef } from '@tanstack/react-table';
import { useCallback, useMemo } from 'react';
import type { ReportData } from '../../../lib/api';
import { formatMoney } from '../../../lib/format';
import { parseSortableMoney, ReportEmptyBanner, SummaryMetricCard } from './shared';

type AgingReport = Extract<ReportData, { reportType: 'receivables-aging' | 'payables-aging' }>;
type AgingPartyRow = AgingReport['byParty'][number];

export function AgingReportView({ report }: { report: AgingReport }) {
  const partyLabel = report.reportType === 'receivables-aging' ? 'Cliente' : 'Proveedor';

  const columns = useMemo<ColumnDef<AgingPartyRow>[]>(
    () => [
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
        meta: { label: 'Por vencer', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: 'Por vencer',
        cell: ({ row }) => formatMoney(row.original.currentPen, 'PEN'),
      },
      {
        id: 'bucket0To30Pen',
        accessorFn: (row) => parseSortableMoney(row.bucket0To30Pen),
        meta: { label: '0-30 d', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: '0-30 d',
        cell: ({ row }) => formatMoney(row.original.bucket0To30Pen, 'PEN'),
      },
      {
        id: 'bucket31To60Pen',
        accessorFn: (row) => parseSortableMoney(row.bucket31To60Pen),
        meta: { label: '31-60 d', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: '31-60 d',
        cell: ({ row }) => formatMoney(row.original.bucket31To60Pen, 'PEN'),
      },
      {
        id: 'bucket61To90Pen',
        accessorFn: (row) => parseSortableMoney(row.bucket61To90Pen),
        meta: { label: '61-90 d', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: '61-90 d',
        cell: ({ row }) => formatMoney(row.original.bucket61To90Pen, 'PEN'),
      },
      {
        id: 'bucket90PlusPen',
        accessorFn: (row) => parseSortableMoney(row.bucket90PlusPen),
        meta: { label: '90+ d', align: 'right', cellClassName: 'font-mono tabular-nums' },
        header: '90+ d',
        cell: ({ row }) => formatMoney(row.original.bucket90PlusPen, 'PEN'),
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
        cell: ({ row }) => formatMoney(row.original.totalPendingPen, 'PEN'),
      },
    ],
    [partyLabel],
  );

  const renderMobileCard = useCallback(
    (p: AgingPartyRow) => (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-foreground">{p.partyName}</span>
          <span className="font-mono font-bold tabular-nums">
            {formatMoney(p.totalPendingPen, 'PEN')}
          </span>
        </div>
        <p className="font-mono text-xs text-muted-foreground tabular-nums">
          {p.documentLabel} {p.documentNumber} · Vencido: {formatMoney(p.overduePen, 'PEN')}
        </p>
      </div>
    ),
    [],
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Total pendiente"
          value={formatMoney(report.totalPendingPen, 'PEN')}
          hint={`Corte al ${report.asOfDate}`}
        />
        <SummaryMetricCard
          label="Por vencer"
          value={formatMoney(report.currentPen, 'PEN')}
          tone="positive"
        />
        <SummaryMetricCard
          label="Vencido"
          value={formatMoney(report.overduePen, 'PEN')}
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
                {formatMoney(bucket.amountPen, 'PEN')}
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
              columns={columns}
              data={report.byParty}
              getRowId={(p) => p.partyId}
              defaultPageSize={25}
              emptyTitle="Sin saldos pendientes"
              labels={UI_COPY.dataTable}
              renderMobileCard={renderMobileCard}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
