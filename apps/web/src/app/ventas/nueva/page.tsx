'use client';

import { AppShell } from '../../../components/app-shell';
import { NewSaleForm } from '../../../components/sales/new-sale-form';

export default function NuevaVentaPage() {
  return <AppShell>{(me) => <NewSaleForm me={me} />}</AppShell>;
}
