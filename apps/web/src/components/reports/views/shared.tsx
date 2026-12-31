'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Card, CardContent } from '@gestion-comercial/ui-web';

export type MetricTone = 'default' | 'positive' | 'warning' | 'danger';

const METRIC_TONE_CLASSES: Record<MetricTone, string> = {
  default: 'text-foreground',
  positive: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-destructive',
};

export function SummaryMetricCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: MetricTone;
}) {
  return (
    <Card>
      <CardContent className="space-y-1 pt-5">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className={`font-mono text-2xl font-bold tabular-nums ${METRIC_TONE_CLASSES[tone]}`}>
          {value}
        </p>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

export function ReportEmptyBanner() {
  return (
    <Card data-testid="report-empty-state">
      <CardContent className="space-y-1.5 py-8 text-center">
        <p className="text-base font-semibold text-foreground">{UI_COPY.reports.emptyTitle}</p>
        <p className="text-sm text-muted-foreground">{UI_COPY.reports.emptyDescription}</p>
      </CardContent>
    </Card>
  );
}

export function parseSortableMoney(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
