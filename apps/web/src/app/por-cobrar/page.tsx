'use client';

import { AppShell } from '../../components/app-shell';
import { ObligationsView } from '../../components/obligations/obligations-view';

export default function PorCobrarPage() {
  return <AppShell>{(me) => <ObligationsView me={me} kind="receivable" />}</AppShell>;
}
