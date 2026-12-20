'use client';

import { AppShell } from '../../../components/app-shell';
import { CounterpartyCreateView } from '../../../components/counterparties/counterparty-create-view';

export default function NuevoProveedorPage() {
  return <AppShell>{(me) => <CounterpartyCreateView mode="supplier" me={me} />}</AppShell>;
}
