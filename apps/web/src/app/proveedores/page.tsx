'use client';

import { AppShell } from '../../components/app-shell';
import { CounterpartyDirectoryView } from '../../components/counterparties/counterparty-directory-view';

export default function ProveedoresPage() {
  return <AppShell>{(me) => <CounterpartyDirectoryView mode="supplier" me={me} />}</AppShell>;
}
