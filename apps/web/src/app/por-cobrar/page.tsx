'use client';

import { Suspense } from 'react';
import { AppShell } from '../../components/app-shell';
import { ObligationsView } from '../../components/obligations/obligations-view';

export default function PorCobrarPage() {
  return (
    <AppShell>
      {(me) => (
        <Suspense fallback={null}>
          <ObligationsView me={me} kind="receivable" />
        </Suspense>
      )}
    </AppShell>
  );
}
