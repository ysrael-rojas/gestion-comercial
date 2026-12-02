'use client';

import { useParams } from 'next/navigation';
import { Suspense } from 'react';
import { AppShell } from '../../../components/app-shell';
import { SaleDetailView } from '../../../components/sales/sale-detail-view';

export default function VentaDetallePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';

  return (
    <AppShell>
      {(me) => (
        <Suspense fallback={null}>
          <SaleDetailView saleId={id} me={me} />
        </Suspense>
      )}
    </AppShell>
  );
}
