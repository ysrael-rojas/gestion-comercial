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
import { Suspense } from 'react';
import { AppShell, canAccessPayables, getDefaultHomeRoute } from '../../components/app-shell';
import { ObligationsView } from '../../components/obligations/obligations-view';

export default function PorPagarPage() {
  return (
    <AppShell>
      {(me) =>
        canAccessPayables(me.role) ? (
          <Suspense fallback={null}>
            <ObligationsView me={me} kind="payable" />
          </Suspense>
        ) : (
          <Card className="mx-auto max-w-xl" data-testid="payables-access-denied">
            <CardHeader>
              <div className="flex items-center gap-2 text-rose-700">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                <CardTitle>{UI_COPY.obligations.accessDeniedPayablesTitle}</CardTitle>
              </div>
              <CardDescription>
                {UI_COPY.obligations.accessDeniedPayablesDescription}
              </CardDescription>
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
