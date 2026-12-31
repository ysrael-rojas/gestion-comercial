'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { type ReportType, resolveReportDateRange } from '@gestion-comercial/domain';
import { Alert, Button, Card, CardContent, CardHeader, CardTitle } from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, FileSpreadsheet, FileText, Lock, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { fetchReport, type MeResponse, type ReportData } from '../../lib/api';
import { formatLimaDateTime } from '../../lib/format';
import { canAccessReports, getDefaultHomeRoute } from '../app-shell';
import { DateShortcutBar, type ReportDateSelection } from './date-shortcut-bar';
import { getReportCatalogItem } from './report-catalog';
import { useReportExport } from './use-report-export';
import { AgingReportView } from './views/aging-report-view';
import { CashFlowReportView, CashTodayReportView } from './views/cash-report-views';
import {
  IncomeStatementReportView,
  PurchasesPeriodReportView,
  SalesPeriodReportView,
} from './views/period-report-views';
import { IgvMonthlyReportView, RentAdvanceReportView } from './views/tax-report-views';

function ReportBody({ report }: { report: ReportData }) {
  switch (report.reportType) {
    case 'cash-today':
      return <CashTodayReportView report={report} />;
    case 'cash-flow':
      return <CashFlowReportView report={report} />;
    case 'receivables-aging':
    case 'payables-aging':
      return <AgingReportView report={report} />;
    case 'sales-period':
      return <SalesPeriodReportView report={report} />;
    case 'purchases-period':
      return <PurchasesPeriodReportView report={report} />;
    case 'igv-monthly':
      return <IgvMonthlyReportView report={report} />;
    case 'rent-advance':
      return <RentAdvanceReportView report={report} />;
    case 'income-statement':
      return <IncomeStatementReportView report={report} />;
  }
}

function ReportDetailSkeleton() {
  return (
    <div role="status" className="space-y-6" aria-busy="true" aria-label="Cargando reporte">
      <div className="grid gap-4 sm:grid-cols-3">
        {[1, 2, 3].map((slot) => (
          <Card key={slot}>
            <CardContent className="space-y-2 pt-5">
              <div className="h-3 w-28 animate-pulse rounded bg-muted" />
              <div className="h-7 w-36 animate-pulse rounded bg-muted" />
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <div className="h-5 w-44 animate-pulse rounded bg-muted" />
        </CardHeader>
        <CardContent className="space-y-3">
          {[1, 2, 3, 4].map((row) => (
            <div key={row} className="h-10 animate-pulse rounded bg-muted" />
          ))}
        </CardContent>
      </Card>
    </div>
  );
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

  const resolvedFromUrl = useMemo<ReportDateSelection>(() => {
    const presetParam = searchParams.get('preset');
    const fromParam = searchParams.get('from');
    const toParam = searchParams.get('to');
    if (
      presetParam === 'today' ||
      presetParam === 'yesterday' ||
      presetParam === 'this_month' ||
      presetParam === 'last_month'
    ) {
      return resolveReportDateRange({ preset: presetParam });
    }
    if (presetParam === 'custom' && fromParam && toParam && fromParam <= toParam) {
      return { preset: 'custom', from: fromParam, to: toParam };
    }
    return resolveReportDateRange({ preset: catalog.defaultPreset });
  }, [catalog.defaultPreset, searchParams]);

  const [selection, setSelection] = useState<ReportDateSelection>(resolvedFromUrl);

  // Sync local selection when URL query params or report slug change in-place
  useEffect(() => {
    setSelection((prev) =>
      prev.preset === resolvedFromUrl.preset &&
      prev.from === resolvedFromUrl.from &&
      prev.to === resolvedFromUrl.to
        ? prev
        : resolvedFromUrl,
    );
  }, [resolvedFromUrl]);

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
        <ReportDetailSkeleton />
      ) : reportQuery.error ? (
        <Alert tone="error" className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {reportQuery.error instanceof Error
              ? reportQuery.error.message
              : 'No pudimos cargar el reporte.'}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => reportQuery.refetch()}
            className="min-h-11"
          >
            Reintentar
          </Button>
        </Alert>
      ) : reportQuery.data ? (
        <ReportBody report={reportQuery.data} />
      ) : null}
    </div>
  );
}
