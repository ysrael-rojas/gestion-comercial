'use client';

import { Suspense } from 'react';
import { AppShell } from '../../components/app-shell';
import { SalesListView } from '../../components/sales/sales-list-view';

export default function VentasPage() {
  return (
    <AppShell>
      {(me) => (
        <Suspense fallback={null}>
          <SalesListView me={me} />
        </Suspense>
      )}
    </AppShell>
  );
}
