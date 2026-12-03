'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Alert, Card } from '@gestion-comercial/ui-web';
import { ArrowLeft, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell, canAccessPurchases } from '../../../components/app-shell';
import { PurchaseDetailView } from '../../../components/purchases/purchase-detail-view';

export default function CompraDetallePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';

  return (
    <AppShell>
      {(me) => {
        if (!canAccessPurchases(me.role)) {
          return (
            <Card className="mx-auto max-w-xl space-y-4">
              <div className="flex items-start gap-3">
                <ShieldAlert
                  className="mt-0.5 h-6 w-6 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h1 className="text-xl font-bold text-foreground">
                    {UI_COPY.purchases.accessDeniedTitle}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {UI_COPY.purchases.accessDeniedDescription}
                  </p>
                </div>
              </div>
              <Alert tone="error">{UI_COPY.purchases.accessDeniedDescription}</Alert>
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

        return (
          <Suspense fallback={null}>
            <PurchaseDetailView purchaseId={id} me={me} />
          </Suspense>
        );
      }}
    </AppShell>
  );
}
