'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Alert, Card } from '@gestion-comercial/ui-web';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { AppShell, canAccessCash } from '../../components/app-shell';
import { CashSessionView } from '../../components/cash/cash-session-view';

export default function CashPage() {
  return (
    <AppShell>
      {(me) => {
        if (!canAccessCash(me.role)) {
          return (
            <Card className="mx-auto max-w-xl space-y-4">
              <div className="flex items-start gap-3">
                <ShieldAlert
                  className="mt-0.5 h-6 w-6 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h1 className="text-xl font-bold text-foreground">
                    {UI_COPY.cash.accessDeniedTitle}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {UI_COPY.cash.accessDeniedDescription}
                  </p>
                </div>
              </div>
              <Alert tone="error">{UI_COPY.cash.accessDeniedDescription}</Alert>
              <div>
                <Link
                  href="/"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-input bg-card px-4 py-2.5 text-base font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.config.backHomeButton}</span>
                </Link>
              </div>
            </Card>
          );
        }

        return <CashSessionView me={me} />;
      }}
    </AppShell>
  );
}
