'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Alert, Card } from '@gestion-comercial/ui-web';
import {
  ArrowLeft,
  Building,
  CreditCard,
  FileText,
  Percent,
  ShieldAlert,
  Users,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { MeResponse } from '../../lib/api';
import { AppShell, canAccessConfig } from '../app-shell';

interface ConfigLayoutProps {
  children: (me: MeResponse, readOnly: boolean) => React.ReactNode;
}

const CONFIG_TABS = [
  { href: '/configuracion/empresa', label: UI_COPY.nav.company, icon: Building },
  { href: '/configuracion/cuentas', label: UI_COPY.nav.accounts, icon: Wallet },
  { href: '/configuracion/formas-de-pago', label: UI_COPY.nav.paymentMethods, icon: CreditCard },
  { href: '/configuracion/usuarios', label: UI_COPY.nav.users, icon: Users },
  { href: '/configuracion/comprobantes', label: UI_COPY.nav.vouchers, icon: FileText },
  { href: '/configuracion/impuestos', label: UI_COPY.nav.taxes, icon: Percent },
] as const;

export function ConfigLayout({ children }: ConfigLayoutProps) {
  const pathname = usePathname();

  return (
    <AppShell>
      {(me) => {
        if (!canAccessConfig(me.role)) {
          return (
            <Card className="mx-auto max-w-xl space-y-4">
              <div className="flex items-start gap-3">
                <ShieldAlert
                  className="mt-0.5 h-6 w-6 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h1 className="text-xl font-bold text-foreground">
                    {UI_COPY.config.accessDeniedTitle}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {UI_COPY.config.accessDeniedDescription}
                  </p>
                </div>
              </div>
              <Alert tone="error">{UI_COPY.config.accessDeniedDescription}</Alert>
              <div>
                <Link
                  href="/"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-input bg-card px-4 py-2.5 text-base font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.config.backHomeButton}</span>
                </Link>
              </div>
            </Card>
          );
        }

        const readOnly = me.role !== 'admin';

        return (
          <div className="space-y-6">
            <div className="flex flex-col gap-4 border-b border-border pb-4">
              <div className="space-y-1">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">
                  {UI_COPY.config.title}
                </h1>
                <p className="text-sm text-muted-foreground">{UI_COPY.config.subtitle}</p>
              </div>

              <nav
                aria-label="Secciones de configuración"
                className="flex flex-wrap items-center gap-2"
              >
                {CONFIG_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = pathname === tab.href;
                  return (
                    <Link
                      key={tab.href}
                      href={tab.href}
                      className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                        active
                          ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                          : 'border-border bg-card text-foreground hover:bg-muted'
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span>{tab.label}</span>
                    </Link>
                  );
                })}
              </nav>

              {readOnly ? <Alert tone="info">{UI_COPY.config.readOnlyBanner}</Alert> : null}
            </div>

            {children(me, readOnly)}
          </div>
        );
      }}
    </AppShell>
  );
}
