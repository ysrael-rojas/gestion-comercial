'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { resolveReportDateRange } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@gestion-comercial/ui-web';
import { Download, Eye, FileSpreadsheet, FileText, Lock, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { MeResponse } from '../../lib/api';
import { canAccessReports, getDefaultHomeRoute } from '../app-shell';
import { DateShortcutBar, type ReportDateSelection } from './date-shortcut-bar';
import { REPORT_CATALOG } from './report-catalog';
import { useReportExport } from './use-report-export';

interface ReportsHubViewProps {
  me: MeResponse;
}

export function ReportsHubView({ me }: ReportsHubViewProps) {
  const allowed = canAccessReports(me.role);
  const readOnly = me.role === 'accountant';
  const initialRange = useMemo(() => resolveReportDateRange({ preset: 'this_month' }), []);
  const [selection, setSelection] = useState<ReportDateSelection>({
    preset: initialRange.preset,
    from: initialRange.from,
    to: initialRange.to,
  });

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
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          {UI_COPY.reports.title}
        </h1>
        <p className="text-sm text-muted-foreground sm:text-base">{UI_COPY.reports.subtitle}</p>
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

      <div
        className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3"
        data-testid="reports-cards-grid"
      >
        {REPORT_CATALOG.map((card) => {
          const copy = UI_COPY.reports.cards[card.slug];
          const Icon = card.icon;
          const isPreparingThis =
            exportState.phase === 'preparing' && exportState.reportType === card.slug;
          const cardPreset =
            card.slug === 'cash-today' && selection.preset === 'this_month'
              ? 'today'
              : selection.preset;
          const cardRange =
            cardPreset === 'custom'
              ? { preset: 'custom' as const, from: selection.from, to: selection.to }
              : resolveReportDateRange({ preset: cardPreset });

          const detailHref = `/reportes/${card.slug}?preset=${encodeURIComponent(cardRange.preset)}&from=${encodeURIComponent(cardRange.from)}&to=${encodeURIComponent(cardRange.to)}`;

          return (
            <Card
              key={card.slug}
              data-testid={`report-card-${card.slug}`}
              className="flex flex-col justify-between gap-4"
            >
              <CardHeader className="space-y-2 pb-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <Badge variant="neutral">{copy.category}</Badge>
                </div>
                <CardTitle className="text-lg leading-snug">{copy.title}</CardTitle>
              </CardHeader>

              <CardContent className="flex flex-1 flex-col justify-between gap-4 pt-0">
                <p className="text-sm text-muted-foreground">{copy.question}</p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Link
                    href={detailHref}
                    data-testid={`report-view-btn-${card.slug}`}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    <span>{UI_COPY.reports.viewButton}</span>
                  </Link>

                  <Button
                    type="button"
                    disabled={exportState.phase === 'preparing'}
                    data-testid={`report-export-btn-${card.slug}`}
                    onClick={() =>
                      startExport({
                        reportType: card.slug,
                        format: card.primaryFormat,
                        preset: cardRange.preset,
                        from: cardRange.from,
                        to: cardRange.to,
                      })
                    }
                    className="min-h-11 flex-1 px-3.5 text-sm font-semibold"
                  >
                    {card.primaryFormat === 'pdf' ? (
                      <FileText className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>
                      {isPreparingThis
                        ? UI_COPY.reports.exportPreparingMessage
                        : card.primaryFormat === 'pdf'
                          ? UI_COPY.reports.pdfButton
                          : UI_COPY.reports.excelButton}
                    </span>
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
