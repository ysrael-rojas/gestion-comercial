'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Alert, Card } from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, ArrowRight, Settings } from 'lucide-react';
import Link from 'next/link';
import { AppShell, canAccessConfig, canAccessMovements } from '../components/app-shell';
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
          <p className="text-sm font-semibold text-slate-700">{UI_COPY.appName}</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {UI_COPY.home.welcomePrefix} {me.name}
          </h1>
          <p className="text-sm text-slate-700">{me.email}</p>
        </header>

        <dl className="grid gap-4 border-y border-slate-200 py-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm font-medium text-slate-700">{UI_COPY.home.companyLabel}</dt>
            <dd className="mt-1 text-base font-semibold text-slate-900">{me.organizationName}</dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-slate-700">{UI_COPY.home.roleLabel}</dt>
            <dd className="mt-1 text-base font-semibold text-slate-900">{ROLE_LABELS[me.role]}</dd>
          </div>
        </dl>

        {healthQuery.data?.status === 'ok' ? (
          <Alert tone="success">{UI_COPY.home.connectionOk}</Alert>
        ) : null}
      </Card>

      {canAccessMovements(me.role) ? (
        <Card className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <ArrowLeftRight className="h-5 w-5 text-slate-800" aria-hidden="true" />
              <span>{UI_COPY.home.movementsCardTitle}</span>
            </h2>
            <p className="text-sm text-slate-700">{UI_COPY.home.movementsCardDescription}</p>
          </div>
          <Link
            href="/movimientos"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-base font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <span>{UI_COPY.home.movementsCardButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Card>
      ) : null}

      {canAccessConfig(me.role) ? (
        <Card className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <Settings className="h-5 w-5 text-slate-800" aria-hidden="true" />
              <span>{UI_COPY.home.configCardTitle}</span>
            </h2>
            <p className="text-sm text-slate-700">{UI_COPY.home.configCardDescription}</p>
          </div>
          <Link
            href="/configuracion"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-base font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <span>{UI_COPY.home.configCardButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Card>
      ) : null}
    </div>
  );
}

export default function HomePage() {
  return <AppShell>{(me) => <HomeContent me={me} />}</AppShell>;
}
