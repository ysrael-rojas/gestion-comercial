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

type SalesPeriodReport = Extract<ReportData, { reportType: 'sales-period' }>;
type PurchasesPeriodReport = Extract<ReportData, { reportType: 'purchases-period' }>;
type IncomeStatementReport = Extract<ReportData, { reportType: 'income-statement' }>;
type SaleItemRow = SalesPeriodReport['items'][number];
type PurchaseItemRow = PurchasesPeriodReport['items'][number];
type ExpenseItemRow = IncomeStatementReport['expenseItems'][number];

export function SalesPeriodReportView({ report }: { report: SalesPeriodReport }) {
  const columns = useMemo<ColumnDef<SaleItemRow>[]>(
    () => [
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
        cell: ({ row }) => <Badge variant="neutral">{row.original.paymentStatusLabel}</Badge>,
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
        cell: ({ row }) => formatMoney(row.original.totalPen, 'PEN'),
      },
    ],
    [],
  );

  const renderMobileCard = useCallback(
    (item: SaleItemRow) => (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono font-semibold text-foreground tabular-nums">
            {item.voucherLabel}
          </span>
          <span className="font-mono font-bold tabular-nums">
            {formatMoney(item.totalPen, 'PEN')}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {item.issueDate} · {item.customerName} · {item.paymentStatusLabel}
        </p>
      </div>
    ),
    [],
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Total vendido"
          value={formatMoney(report.totalPen, 'PEN')}
          hint={`${report.salesCount} comprobantes`}
        />
        <SummaryMetricCard
          label="Cobrado"
          value={formatMoney(report.collectedPen, 'PEN')}
          tone="positive"
        />
        <SummaryMetricCard label="Por cobrar" value={formatMoney(report.pendingPen, 'PEN')} />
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
              columns={columns}
              data={report.items}
              getRowId={(item) => item.saleId}
              defaultPageSize={25}
              emptyTitle="Sin comprobantes en el periodo"
              labels={UI_COPY.dataTable}
              renderMobileCard={renderMobileCard}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function PurchasesPeriodReportView({ report }: { report: PurchasesPeriodReport }) {
  const columns = useMemo<ColumnDef<PurchaseItemRow>[]>(
    () => [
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
        cell: ({ row }) => formatMoney(row.original.totalPen, 'PEN'),
      },
    ],
    [],
  );

  const renderMobileCard = useCallback(
    (item: PurchaseItemRow) => (
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono font-semibold text-foreground tabular-nums">
            {item.voucherLabel}
          </span>
          <span className="font-mono font-bold tabular-nums">
            {formatMoney(item.totalPen, 'PEN')}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {item.issueDate} · {item.supplierName} · Descuenta IGV: {item.deductibleIgvLabel}
        </p>
      </div>
    ),
    [],
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Total comprado"
          value={formatMoney(report.totalPen, 'PEN')}
          hint={`${report.purchasesCount} comprobantes`}
        />
        <SummaryMetricCard
          label="IGV válido para descontar"
          value={formatMoney(report.deductibleIgvPen, 'PEN')}
          tone="positive"
        />
        <SummaryMetricCard label="Por pagar" value={formatMoney(report.pendingPen, 'PEN')} />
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
              columns={columns}
              data={report.items}
              getRowId={(item) => item.purchaseId}
              defaultPageSize={25}
              emptyTitle="Sin compras en el periodo"
              labels={UI_COPY.dataTable}
              renderMobileCard={renderMobileCard}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function IncomeStatementReportView({ report }: { report: IncomeStatementReport }) {
  const columns = useMemo<ColumnDef<ExpenseItemRow>[]>(
    () => [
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
        cell: ({ row }) => formatMoney(row.original.amountPen, 'PEN'),
      },
    ],
    [],
  );

  const renderMobileCard = useCallback(
    (e: ExpenseItemRow) => (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-foreground">{e.description}</span>
          <span className="font-mono font-bold tabular-nums">
            {formatMoney(e.amountPen, 'PEN')}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          {e.businessDate} · {e.accountName}
        </p>
      </div>
    ),
    [],
  );

  const resultTone =
    report.resultStatus === 'profit'
      ? 'positive'
      : report.resultStatus === 'loss'
        ? 'danger'
        : 'default';

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SummaryMetricCard
          label="Ventas netas (sin IGV)"
          value={formatMoney(report.salesNetPen, 'PEN')}
          hint={`${report.salesCount} ventas`}
        />
        <SummaryMetricCard
          label="Compras netas (sin IGV)"
          value={formatMoney(report.purchasesNetPen, 'PEN')}
          hint={`${report.purchasesCount} compras`}
        />
        <SummaryMetricCard
          label="Resultado neto estimado"
          value={formatMoney(report.netResultPen, 'PEN')}
          tone={resultTone}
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
              {formatMoney(report.salesNetPen, 'PEN')}
            </span>
          </div>
          <div className="flex items-center justify-between border-b border-border pb-2">
            <span>(-) Compras netas del periodo</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatMoney(report.purchasesNetPen, 'PEN')}
            </span>
          </div>
          <div className="flex items-center justify-between border-b border-border pb-2 font-semibold">
            <span>(=) Margen bruto estimado</span>
            <span className="font-mono tabular-nums">
              {formatMoney(report.grossMarginPen, 'PEN')}
            </span>
          </div>
          <div className="flex items-center justify-between border-b border-border pb-2">
            <span>(-) Gastos y salidas directas</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatMoney(report.operatingExpensesPen, 'PEN')}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1 text-base font-bold">
            <span>(=) Resultado neto estimado</span>
            <span className="font-mono tabular-nums">
              {formatMoney(report.netResultPen, 'PEN')}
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
              columns={columns}
              data={report.expenseItems}
              getRowId={(e) => e.id}
              defaultPageSize={25}
              emptyTitle="Sin gastos registrados"
              labels={UI_COPY.dataTable}
              renderMobileCard={renderMobileCard}
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
