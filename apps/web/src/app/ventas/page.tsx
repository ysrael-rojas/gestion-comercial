'use client';

import { AppShell } from '../../components/app-shell';
import { SalesListView } from '../../components/sales/sales-list-view';

export default function VentasPage() {
  return <AppShell>{(me) => <SalesListView me={me} />}</AppShell>;
}
