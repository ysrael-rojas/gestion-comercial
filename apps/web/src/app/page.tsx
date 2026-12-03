'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Alert, Card } from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  ArrowRight,
  Banknote,
  ReceiptText,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import {
  AppShell,
  canAccessCash,
  canAccessConfig,
  canAccessDashboard,
  canAccessMovements,
  canAccessPurchases,
  canCollectSales,
} from '../components/app-shell';
import { SellerHomeView } from '../components/seller/seller-home-view';
import { fetchApiHealth, type MeResponse } from '../lib/api';

function HomeContent({ me }: { me: MeResponse }) {
  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: fetchApiHealth,
  });

  return (
    <div className="mx-auto grid max-w-4xl gap-6">
      <Card className="space-y-6">
        <header className="space-y-1">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase">
            {UI_COPY.appName}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {UI_COPY.home.welcomePrefix} {me.name}
          </h1>
          <p className="text-sm text-muted-foreground">{me.email}</p>
        </header>

        <dl className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-border/70 bg-muted/50 p-3.5">
            <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {UI_COPY.home.companyLabel}
            </dt>
            <dd className="mt-1 text-base font-bold text-foreground">{me.organizationName}</dd>
          </div>
          <div className="rounded-lg border border-border/70 bg-muted/50 p-3.5">
            <dt className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {UI_COPY.home.roleLabel}
            </dt>
            <dd className="mt-1 text-base font-bold text-foreground">{ROLE_LABELS[me.role]}</dd>
          </div>
        </dl>

        {healthQuery.data?.status === 'ok' ? (
          <Alert tone="success">{UI_COPY.home.connectionOk}</Alert>
        ) : null}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {canCollectSales(me.role) ? (
          <Card className="flex flex-col justify-between gap-4 border-primary/30 bg-primary/5">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Banknote className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 className="text-lg font-bold text-foreground">
                  {UI_COPY.home.collectCardTitle}
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">{UI_COPY.home.collectCardDescription}</p>
            </div>
            <Link
              href="/cobrar"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span>{UI_COPY.home.collectCardButton}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Card>
        ) : null}

        <Card className="flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex size-9 items-center justify-center rounded-lg bg-blue-50 text-primary">
                <ReceiptText className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="text-lg font-bold text-foreground">{UI_COPY.home.salesCardTitle}</h2>
            </div>
            <p className="text-sm text-muted-foreground">{UI_COPY.home.salesCardDescription}</p>
          </div>
          <Link
            href="/ventas"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>{UI_COPY.home.salesCardButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Card>

        {canAccessPurchases(me.role) ? (
          <Card className="flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
                  <ShoppingBag className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 className="text-lg font-bold text-foreground">
                  {UI_COPY.home.purchasesCardTitle}
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">
                {UI_COPY.home.purchasesCardDescription}
              </p>
            </div>
            <Link
              href="/compras"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span>{UI_COPY.home.purchasesCardButton}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Card>
        ) : null}

        <Card className="flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex size-9 items-center justify-center rounded-lg bg-blue-50 text-primary">
                <Users className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="text-lg font-bold text-foreground">
                {UI_COPY.home.customersCardTitle}
              </h2>
            </div>
            <p className="text-sm text-muted-foreground">{UI_COPY.home.customersCardDescription}</p>
          </div>
          <Link
            href="/clientes"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>{UI_COPY.home.customersCardButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Card>

        <Card className="flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex size-9 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
                <Truck className="h-5 w-5" aria-hidden="true" />
              </span>
              <h2 className="text-lg font-bold text-foreground">
                {UI_COPY.home.suppliersCardTitle}
              </h2>
            </div>
            <p className="text-sm text-muted-foreground">{UI_COPY.home.suppliersCardDescription}</p>
          </div>
          <Link
            href="/proveedores"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>{UI_COPY.home.suppliersCardButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Card>

        {canAccessMovements(me.role) ? (
          <Card className="flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                  <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 className="text-lg font-bold text-foreground">
                  {UI_COPY.home.movementsCardTitle}
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">
                {UI_COPY.home.movementsCardDescription}
              </p>
            </div>
            <Link
              href="/movimientos"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span>{UI_COPY.home.movementsCardButton}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Card>
        ) : null}

        {canAccessCash(me.role) ? (
          <Card className="flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                  <Wallet className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 className="text-lg font-bold text-foreground">{UI_COPY.home.cashCardTitle}</h2>
              </div>
              <p className="text-sm text-muted-foreground">{UI_COPY.home.cashCardDescription}</p>
            </div>
            <Link
              href="/caja"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span>{UI_COPY.home.cashCardButton}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Card>
        ) : null}

        {canAccessConfig(me.role) ? (
          <Card className="flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex size-9 items-center justify-center rounded-lg bg-blue-50 text-primary">
                  <Settings className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 className="text-lg font-bold text-foreground">
                  {UI_COPY.home.configCardTitle}
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">{UI_COPY.home.configCardDescription}</p>
            </div>
            <Link
              href="/configuracion"
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span>{UI_COPY.home.configCardButton}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function DashboardRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/resumen');
  }, [router]);

  return (
    <div className="flex min-h-[40vh] items-center justify-center text-sm font-medium text-slate-700">
      {UI_COPY.home.loadingProfile}
    </div>
  );
}

export default function HomePage() {
  return (
    <AppShell>
      {(me) =>
        me.role === 'seller' ? (
          <SellerHomeView me={me} />
        ) : canAccessDashboard(me.role) ? (
          <DashboardRedirect />
        ) : (
          <HomeContent me={me} />
        )
      }
    </AppShell>
  );
}
