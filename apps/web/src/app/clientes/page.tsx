'use client';

import { AppShell } from '../../components/app-shell';
import { CounterpartyDirectoryView } from '../../components/counterparties/counterparty-directory-view';

export default function ClientesPage() {
  return <AppShell>{(me) => <CounterpartyDirectoryView mode="customer" me={me} />}</AppShell>;
}
