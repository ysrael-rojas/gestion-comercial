'use client';

import { AppShell } from '../../components/app-shell';
import { CollectSaleFlow } from '../../components/payments/collect-sale-flow';

export default function CollectSalePage() {
  return <AppShell>{(me) => <CollectSaleFlow me={me} />}</AppShell>;
}
