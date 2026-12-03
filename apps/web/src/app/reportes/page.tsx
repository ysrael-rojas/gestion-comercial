'use client';

import { AppShell } from '../../components/app-shell';
import { ReportsHubView } from '../../components/reports/reports-hub-view';

export default function ReportsPage() {
  return <AppShell>{(me) => <ReportsHubView me={me} />}</AppShell>;
}
