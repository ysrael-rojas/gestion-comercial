'use client';

import { AppShell } from '../../../components/app-shell';
import { CounterpartyCreateView } from '../../../components/counterparties/counterparty-create-view';

export default function NuevoClientePage() {
  return <AppShell>{(me) => <CounterpartyCreateView mode="customer" me={me} />}</AppShell>;
}
