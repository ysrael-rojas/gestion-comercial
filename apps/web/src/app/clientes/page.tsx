'use client';

import { Suspense } from 'react';
import { AppShell } from '../../components/app-shell';
import { CounterpartyDirectoryView } from '../../components/counterparties/counterparty-directory-view';

export default function ClientesPage() {
  return (
    <AppShell>
      {(me) => (
        <Suspense fallback={null}>
          <CounterpartyDirectoryView mode="customer" me={me} />
        </Suspense>
      )}
    </AppShell>
  );
}
