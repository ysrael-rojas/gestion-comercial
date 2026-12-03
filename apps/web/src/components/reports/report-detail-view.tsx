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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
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
              label="Saldo en caja al corte"
              value={
                report.closingBalancePen !== null
                  ? formatMoney('PEN', report.closingBalancePen)
                  : 'Sin registros'
              }
            />
          </div>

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
                    <>
                      <div className="space-y-3 sm:hidden">
                        {report.sessions.map((s) => (
                          <div key={s.id} className="space-y-2 rounded-lg border border-border p-3">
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
                                  {formatMoney('PEN', s.openingAmount)}
                                </span>
                              </div>
                              <div>
                                <span className="text-muted-foreground">Debería tener: </span>
                                <span className="font-mono font-semibold tabular-nums">
                                  {formatMoney('PEN', s.expectedAmount)}
                                </span>
                              </div>
                              {s.countedAmount ? (
                                <div>
                                  <span className="text-muted-foreground">Conté: </span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {formatMoney('PEN', s.countedAmount)}
                                  </span>
                                </div>
                              ) : null}
                              {s.differenceAmount ? (
                                <div>
                                  <span className="text-muted-foreground">Diferencia: </span>
                                  <span className="font-mono font-semibold tabular-nums">
                                    {formatMoney('PEN', s.differenceAmount)}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="hidden sm:block">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Caja</TableHead>
                              <TableHead>Estado</TableHead>
                              <TableHead className="text-right">Apertura</TableHead>
                              <TableHead className="text-right">La caja debería tener</TableHead>
                              <TableHead className="text-right">Conté</TableHead>
                              <TableHead className="text-right">Diferencia</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {report.sessions.map((s) => (
                              <TableRow key={s.id}>
                                <TableCell className="font-medium">{s.accountName}</TableCell>
                                <TableCell>
                                  <Badge variant={s.status === 'open' ? 'info' : 'neutral'}>
                                    {s.status === 'open' ? 'Abierta' : 'Cerrada'}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right font-mono tabular-nums">
                                  {formatMoney('PEN', s.openingAmount)}
                                </TableCell>
                                <TableCell className="text-right font-mono tabular-nums">
                                  {formatMoney('PEN', s.expectedAmount)}
                                </TableCell>
                                <TableCell className="text-right font-mono tabular-nums">
                                  {s.countedAmount ? formatMoney('PEN', s.countedAmount) : '—'}
                                </TableCell>
                                <TableCell className="text-right font-mono tabular-nums">
                                  {s.differenceAmount
                                    ? formatMoney('PEN', s.differenceAmount)
                                    : '—'}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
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
                    <>
                      <div className="space-y-2 sm:hidden">
                        {report.movements.map((m) => (
                          <div key={m.id} className="space-y-1 rounded-lg border border-border p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {m.description}
                              </span>
                              <span className="font-mono text-sm font-bold tabular-nums">
                                {m.direction === 'out' ? '-' : '+'}
                                {formatMoney('PEN', m.amountPen)}
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {m.businessDate} · {m.actorName} · {m.methodLabel}
                            </p>
                          </div>
                        ))}
                      </div>

                      <div className="hidden sm:block">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Fecha</TableHead>
                              <TableHead>Tipo</TableHead>
                              <TableHead>Medio</TableHead>
                              <TableHead>Registrado por</TableHead>
                              <TableHead>Detalle</TableHead>
                              <TableHead className="text-right">Monto</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {report.movements.map((m) => (
                              <TableRow key={m.id}>
                                <TableCell>{m.businessDate}</TableCell>
                                <TableCell>{m.directionLabel}</TableCell>
                                <TableCell>{m.methodLabel}</TableCell>
                                <TableCell>{m.actorName}</TableCell>
                                <TableCell>{m.description}</TableCell>
                                <TableCell className="text-right font-mono font-semibold tabular-nums">
                                  {formatMoney('PEN', m.amountPen)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    </>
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
                <div className="space-y-3 sm:hidden">
                  {report.accounts.map((acc) => (
                    <div
                      key={acc.accountId}
                      className="space-y-2 rounded-lg border border-border p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{acc.accountName}</span>
                        <Badge variant="neutral">{acc.kindLabel}</Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 text-xs">
                        <div>
                          Inicio:{' '}
                          <span className="font-mono">
                            {formatMoney(acc.currency, acc.openingPeriodBalance)}
                          </span>
                        </div>
                        <div>
                          Cierre:{' '}
                          <span className="font-mono font-bold">
                            {formatMoney(acc.currency, acc.closingPeriodBalance)}
                          </span>
                        </div>
                        <div>
                          Entró:{' '}
                          <span className="font-mono">
                            {formatMoney(acc.currency, acc.totalIn)}
                          </span>
                        </div>
                        <div>
                          Salió:{' '}
                          <span className="font-mono">
                            {formatMoney(acc.currency, acc.totalOut)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Cuenta</TableHead>
                        <TableHead>Tipo</TableHead>
                        <TableHead className="text-right">Inicio</TableHead>
                        <TableHead className="text-right">Entradas</TableHead>
                        <TableHead className="text-right">Salidas</TableHead>
                        <TableHead className="text-right">Flujo neto</TableHead>
                        <TableHead className="text-right">Saldo al cierre</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.accounts.map((acc) => (
                        <TableRow key={acc.accountId}>
                          <TableCell className="font-medium">{acc.accountName}</TableCell>
                          <TableCell>{acc.kindLabel}</TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.openingPeriodBalance)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.totalIn)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.totalOut)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney(acc.currency, acc.netFlow)}
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold tabular-nums">
                            {formatMoney(acc.currency, acc.closingPeriodBalance)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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
                <div className="space-y-3 sm:hidden">
                  {report.byParty.map((p) => (
                    <div key={p.partyId} className="space-y-2 rounded-lg border border-border p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{p.partyName}</span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', p.totalPendingPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {p.documentLabel} {p.documentNumber} · Vencido:{' '}
                        {formatMoney('PEN', p.overduePen)}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{partyLabel}</TableHead>
                        <TableHead className="text-right">Por vencer</TableHead>
                        <TableHead className="text-right">0-30 d</TableHead>
                        <TableHead className="text-right">31-60 d</TableHead>
                        <TableHead className="text-right">61-90 d</TableHead>
                        <TableHead className="text-right">90+ d</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.byParty.map((p) => (
                        <TableRow key={p.partyId}>
                          <TableCell className="font-medium">
                            <div>{p.partyName}</div>
                            <div className="text-xs text-muted-foreground">
                              {p.documentLabel} {p.documentNumber}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney('PEN', p.currentPen)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney('PEN', p.bucket0To30Pen)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney('PEN', p.bucket31To60Pen)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney('PEN', p.bucket61To90Pen)}
                          </TableCell>
                          <TableCell className="text-right font-mono tabular-nums">
                            {formatMoney('PEN', p.bucket90PlusPen)}
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold tabular-nums">
                            {formatMoney('PEN', p.totalPendingPen)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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
                <div className="space-y-3 sm:hidden">
                  {report.items.map((item) => (
                    <div
                      key={item.saleId}
                      className="space-y-1.5 rounded-lg border border-border p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{item.voucherLabel}</span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', item.totalPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.issueDate} · {item.customerName} · {item.paymentStatusLabel}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fecha</TableHead>
                        <TableHead>Comprobante</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Cobro</TableHead>
                        <TableHead>Registrado por</TableHead>
                        <TableHead className="text-right">Total (S/)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.items.map((item) => (
                        <TableRow key={item.saleId}>
                          <TableCell>{item.issueDate}</TableCell>
                          <TableCell className="font-medium">{item.voucherLabel}</TableCell>
                          <TableCell>{item.customerName}</TableCell>
                          <TableCell>
                            <Badge variant="neutral">{item.paymentStatusLabel}</Badge>
                          </TableCell>
                          <TableCell>{item.sellerName}</TableCell>
                          <TableCell className="text-right font-mono font-bold tabular-nums">
                            {formatMoney('PEN', item.totalPen)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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
                <div className="space-y-3 sm:hidden">
                  {report.items.map((item) => (
                    <div
                      key={item.purchaseId}
                      className="space-y-1.5 rounded-lg border border-border p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{item.voucherLabel}</span>
                        <span className="font-mono font-bold tabular-nums">
                          {formatMoney('PEN', item.totalPen)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {item.issueDate} · {item.supplierName} · Descuenta IGV:{' '}
                        {item.deductibleIgvLabel}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fecha</TableHead>
                        <TableHead>Comprobante</TableHead>
                        <TableHead>Proveedor</TableHead>
                        <TableHead>Descuenta IGV</TableHead>
                        <TableHead>Pago</TableHead>
                        <TableHead className="text-right">Total (S/)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.items.map((item) => (
                        <TableRow key={item.purchaseId}>
                          <TableCell>{item.issueDate}</TableCell>
                          <TableCell className="font-medium">{item.voucherLabel}</TableCell>
                          <TableCell>{item.supplierName}</TableCell>
                          <TableCell>
                            <Badge variant={item.isDeductibleIgv ? 'success' : 'neutral'}>
                              {item.deductibleIgvLabel}
                            </Badge>
                          </TableCell>
                          <TableCell>{item.paymentStatusLabel}</TableCell>
                          <TableCell className="text-right font-mono font-bold tabular-nums">
                            {formatMoney('PEN', item.totalPen)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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
                <div className="space-y-3 sm:hidden">
                  {report.documents.map((doc) => (
                    <div
                      key={`${doc.kind}-${doc.issueDate}-${doc.voucherLabel}-${doc.partyDocument}`}
                      className="space-y-1 rounded-lg border border-border p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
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
                  ))}
                </div>

                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Operación</TableHead>
                        <TableHead>Fecha</TableHead>
                        <TableHead>Comprobante</TableHead>
                        <TableHead>Cliente / Proveedor</TableHead>
                        <TableHead>Aplica al cálculo</TableHead>
                        <TableHead className="text-right">IGV (S/)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.documents.map((doc) => (
                        <TableRow
                          key={`${doc.kind}-${doc.issueDate}-${doc.voucherLabel}-${doc.partyDocument}`}
                        >
                          <TableCell>{doc.kindLabel}</TableCell>
                          <TableCell>{doc.issueDate}</TableCell>
                          <TableCell className="font-medium">{doc.voucherLabel}</TableCell>
                          <TableCell>{doc.partyName}</TableCell>
                          <TableCell>{doc.appliesToBalanceLabel}</TableCell>
                          <TableCell className="text-right font-mono font-bold tabular-nums">
                            {formatMoney('PEN', doc.igvPen)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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
                <div className="space-y-2 sm:hidden">
                  {report.expenseItems.map((e) => (
                    <div key={e.id} className="space-y-1 rounded-lg border border-border p-3">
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
                  ))}
                </div>

                <div className="hidden sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fecha</TableHead>
                        <TableHead>Cuenta</TableHead>
                        <TableHead>Descripción</TableHead>
                        <TableHead className="text-right">Monto (S/)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {report.expenseItems.map((e) => (
                        <TableRow key={e.id}>
                          <TableCell>{e.businessDate}</TableCell>
                          <TableCell>{e.accountName}</TableCell>
                          <TableCell>{e.description}</TableCell>
                          <TableCell className="text-right font-mono font-bold tabular-nums">
                            {formatMoney('PEN', e.amountPen)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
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
