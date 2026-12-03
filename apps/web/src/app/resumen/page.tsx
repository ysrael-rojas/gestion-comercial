'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@gestion-comercial/ui-web';
import { ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { AppShell, canAccessDashboard, getDefaultHomeRoute } from '../../components/app-shell';
import { DailySummaryView } from '../../components/dashboard/daily-summary-view';

export default function ResumenPage() {
  return (
    <AppShell>
      {(me) =>
        canAccessDashboard(me.role) ? (
          <DailySummaryView me={me} />
        ) : (
          <Card className="mx-auto max-w-xl" data-testid="resumen-access-denied">
            <CardHeader>
              <div className="flex items-center gap-2 text-rose-700">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                <CardTitle>{UI_COPY.dashboard.accessDeniedTitle}</CardTitle>
              </div>
              <CardDescription>{UI_COPY.dashboard.accessDeniedDescription}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link
                href={getDefaultHomeRoute(me.role)}
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                {UI_COPY.config.backHomeButton}
              </Link>
            </CardContent>
          </Card>
        )
      }
    </AppShell>
  );
}
