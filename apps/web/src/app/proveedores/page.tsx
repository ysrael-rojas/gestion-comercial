'use client';

import { Suspense } from 'react';
import { AppShell } from '../../components/app-shell';
import { CounterpartyDirectoryView } from '../../components/counterparties/counterparty-directory-view';

export default function ProveedoresPage() {
  return (
    <AppShell>
      {(me) => (
        <Suspense fallback={null}>
          <CounterpartyDirectoryView mode="supplier" me={me} />
        </Suspense>
      )}
    </AppShell>
  );
}
