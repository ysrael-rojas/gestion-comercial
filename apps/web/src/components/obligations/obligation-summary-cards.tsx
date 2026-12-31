'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Card, CardContent } from '@gestion-comercial/ui-web';
import { formatPen } from '../../lib/format';

export interface ObligationSummaryCardsProps {
  pendingCount: number;
  pendingTotalPen: string;
  overdueCount: number;
  overdueTotalPen: string;
}

export function ObligationSummaryCards({
  pendingCount,
  pendingTotalPen,
  overdueCount,
  overdueTotalPen,
}: ObligationSummaryCardsProps) {
  const copy = UI_COPY.obligations;

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CardContent className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-sm font-semibold text-slate-700">{copy.summaryPendingLabel}</p>
            <p className="text-xs font-medium text-slate-700">
              {pendingCount} {pendingCount === 1 ? 'cuota' : 'cuotas'}
            </p>
          </div>
          <p className="text-right font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {formatPen(pendingTotalPen)}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="flex items-center justify-between gap-4 p-4">
          <div>
            <p className="text-sm font-semibold text-rose-800">{copy.summaryOverdueLabel}</p>
            <p className="text-xs font-medium text-slate-700">
              {overdueCount} {overdueCount === 1 ? 'cuota vencida' : 'cuotas vencidas'}
            </p>
          </div>
          <p className="text-right font-mono text-2xl font-bold text-rose-800 tabular-nums">
            {formatPen(overdueTotalPen)}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
