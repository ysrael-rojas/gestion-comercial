'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Card } from '@gestion-comercial/ui-web';
import { ArrowRight, Building, CreditCard, FileText, Percent, Users, Wallet } from 'lucide-react';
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
    href: '/configuracion/formas-de-pago',
    title: UI_COPY.nav.paymentMethods,
    description: UI_COPY.config.overview.paymentMethodsDescription,
    icon: CreditCard,
  },
  {
    href: '/configuracion/usuarios',
    title: UI_COPY.nav.users,
    description: UI_COPY.config.overview.usersDescription,
    icon: Users,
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
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {SECTIONS.map((section) => {
              const Icon = section.icon;
              return (
                <Card key={section.href} className="flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2.5">
                      <span className="inline-flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <h2 className="text-lg font-bold text-foreground">{section.title}</h2>
                    </div>
                    <p className="text-sm text-muted-foreground">{section.description}</p>
                  </div>
                  <Link
                    href={section.href}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-input bg-card px-4 py-2 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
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
