'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Alert, Button, Card } from '@gestion-comercial/ui-web';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { fetchApiHealth, fetchCurrentUser } from '../lib/api';
import { authClient } from '../lib/auth-client';

export default function HomePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: fetchCurrentUser,
    retry: false,
  });

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: fetchApiHealth,
    enabled: Boolean(meQuery.data),
  });

  useEffect(() => {
    if (meQuery.error && (meQuery.error as Error & { status?: number }).status === 401) {
      router.replace('/login');
    }
  }, [meQuery.error, router]);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await authClient.signOut();
      queryClient.clear();
      router.replace('/login');
      router.refresh();
    } finally {
      setIsLoggingOut(false);
    }
  }

  if (meQuery.isLoading) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-4 py-8">
        <Card className="space-y-3" aria-busy="true">
          <div className="h-5 w-40 animate-pulse rounded bg-slate-200" />
          <p className="text-base text-slate-700">{UI_COPY.home.loadingProfile}</p>
        </Card>
      </main>
    );
  }

  if (meQuery.error) {
    const status = (meQuery.error as Error & { status?: number }).status;
    if (status === 401) {
      return null;
    }

    return (
      <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-4 py-8">
        <Card className="space-y-4">
          <Alert tone="error">{UI_COPY.home.loadError}</Alert>
          <Button onClick={() => meQuery.refetch()} className="w-full sm:w-auto">
            {UI_COPY.home.retryButton}
          </Button>
        </Card>
      </main>
    );
  }

  const me = meQuery.data;
  if (!me) return null;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-4 py-8">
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

        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            onClick={handleLogout}
            disabled={isLoggingOut}
            className="w-full sm:w-auto"
          >
            {UI_COPY.auth.logoutButton}
          </Button>
        </div>
      </Card>
    </main>
  );
}
