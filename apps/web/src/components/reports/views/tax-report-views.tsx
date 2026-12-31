'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  Alert,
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

type IgvMonthlyReport = Extract<ReportData, { reportType: 'igv-monthly' }>;
type RentAdvanceReport = Extract<ReportData, { reportType: 'rent-advance' }>;
type IgvDocumentRow = IgvMonthlyReport['documents'][number];

export function IgvMonthlyReportView({ report }: { report: IgvMonthlyReport }) {
  const columns = useMemo<ColumnDef<IgvDocumentRow>[]>(
    () => [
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
        cell: ({ row }) => formatMoney(row.original.igvPen, 'PEN'),
      },
    ],
    [],
  );

  const renderMobileCard = useCallback(
    (doc: IgvDocumentRow) => (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono font-semibold text-foreground tabular-nums">
            {doc.kindLabel} · {doc.voucherLabel}
          </span>
          <span className="font-mono font-bold tabular-nums">{formatMoney(doc.igvPen, 'PEN')}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {doc.issueDate} · {doc.partyName} · {doc.appliesToBalanceLabel}
        </p>
      </div>
    ),
    [],
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="IGV de tus ventas"
          value={formatMoney(report.salesIgvPen, 'PEN')}
          hint={`${report.salesCount} comprobantes`}
        />
        <SummaryMetricCard
          label="IGV de compras válidas"
          value={formatMoney(report.purchasesValidIgvPen, 'PEN')}
          hint={`${report.deductiblePurchasesCount} comprobantes`}
          tone="positive"
        />
        <SummaryMetricCard
          label={report.status === 'in_favor' ? 'Saldo a favor' : 'IGV a pagar a SUNAT'}
          value={formatMoney(
            report.status === 'in_favor' ? report.favorBalancePen : report.amountToPayPen,
            'PEN',
          )}
          tone={report.status === 'in_favor' ? 'positive' : 'warning'}
        />
      </div>

      <Alert tone="info">
        Compras que no descuentan IGV en este periodo:{' '}
        <strong className="font-mono">
          {formatMoney(report.purchasesNonDeductibleIgvPen, 'PEN')}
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
              columns={columns}
              data={report.documents}
              getRowId={(doc) =>
                `${doc.kind}-${doc.issueDate}-${doc.voucherLabel}-${doc.partyDocument}`
              }
              defaultPageSize={25}
              emptyTitle="Sin comprobantes incluidos"
              labels={UI_COPY.dataTable}
              renderMobileCard={renderMobileCard}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function RentAdvanceReportView({ report }: { report: RentAdvanceReport }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Ingresos netos del periodo"
          value={formatMoney(report.periodNetIncomePen, 'PEN')}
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
          value={formatMoney(report.advancePaymentPen, 'PEN')}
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
              {formatMoney(report.uitValuePen, 'PEN')}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
            <span className="text-muted-foreground">Tope anual ({report.uitLimit} UIT)</span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              {formatMoney(report.thresholdPen, 'PEN')}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
            <span className="text-muted-foreground">
              Ingresos netos acumulados {report.fiscalYear}
            </span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              {formatMoney(report.annualNetIncomePen, 'PEN')}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{report.uitLegalReference}</p>
          <Alert tone="info">{report.legalNote}</Alert>
        </CardContent>
      </Card>
    </div>
  );
}
