'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Card } from '@gestion-comercial/ui-web';
import { ArrowRight, Building, FileText, Percent, Wallet } from 'lucide-react';
import Link from 'next/link';
import { ConfigLayout } from '../../components/config/config-layout';
import { RecentChangesPanel } from '../../components/config/recent-changes-panel';

const SECTIONS = [
  {
    href: '/configuracion/empresa',
    title: UI_COPY.nav.company,
    description: UI_COPY.config.overview.companyDescription,
    icon: Building,
  },
  {
    href: '/configuracion/cuentas',
    title: UI_COPY.nav.accounts,
    description: UI_COPY.config.overview.accountsDescription,
    icon: Wallet,
  },
  {
    href: '/configuracion/comprobantes',
    title: UI_COPY.nav.vouchers,
    description: UI_COPY.config.overview.vouchersDescription,
    icon: FileText,
  },
  {
    href: '/configuracion/impuestos',
    title: UI_COPY.nav.taxes,
    description: UI_COPY.config.overview.taxesDescription,
    icon: Percent,
  },
] as const;

export default function ConfigOverviewPage() {
  return (
    <ConfigLayout>
      {(_me, readOnly) => (
        <div className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              return (
                <Card key={section.href} className="flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
                      <Icon className="h-5 w-5 text-slate-800" aria-hidden="true" />
                      <span>{section.title}</span>
                    </h2>
                    <p className="text-sm text-slate-700">{section.description}</p>
                  </div>
                  <Link
                    href={section.href}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-700"
                  >
                    <span>{UI_COPY.config.overview.openSectionButton}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Card>
              );
            })}
          </div>

          <RecentChangesPanel readOnly={readOnly} />
        </div>
      )}
    </ConfigLayout>
  );
}
