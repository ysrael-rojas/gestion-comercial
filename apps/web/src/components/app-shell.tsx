'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Alert, Badge, Button, Card } from '@gestion-comercial/ui-web';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, LogOut } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, fetchCurrentUser, type MeResponse } from '../lib/api';
import { authClient } from '../lib/auth-client';
import { buildNavGroups } from './nav-items';
import { SidebarShell } from './sidebar-shell';

export function canAccessConfig(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'accountant';
}

export function canAccessMovements(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'cashier' || role === 'accountant';
}

export function canAccessCash(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'cashier' || role === 'accountant';
}

export function canAccessPurchases(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'cashier' || role === 'accountant';
}

export function canAccessDashboard(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'accountant';
}

export function canAccessReceivables(_role: MeResponse['role']): boolean {
  return true;
}

export function canAccessPayables(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'cashier' || role === 'accountant';
}

export function canAccessReports(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'accountant';
}

export function getDefaultHomeRoute(role: MeResponse['role']): string {
  return canAccessDashboard(role) ? '/resumen' : '/';
}

interface AppShellProps {
  children: (me: MeResponse) => React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: fetchCurrentUser,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        return false;
      }
      return failureCount < 1;
    },
  });

  useEffect(() => {
    if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
      router.replace('/login');
    }
  }, [meQuery.error, router]);

  const me = meQuery.data;

  useEffect(() => {
    if (me && !me.isSetupComplete && me.role === 'admin' && !pathname.startsWith('/asistente')) {
      router.replace('/asistente');
    }
  }, [me, pathname, router]);

  const navGroups = useMemo(() => {
    if (!me) return [];
    return buildNavGroups(me, {
      canAccessConfig,
      canAccessMovements,
      canAccessCash,
      canAccessPurchases,
      canAccessDashboard,
      canAccessPayables,
      canAccessReports,
      getDefaultHomeRoute,
    });
  }, [me]);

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
      <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col justify-center px-4 py-8">
        <Card className="space-y-3" aria-busy="true">
          <div className="h-5 w-44 animate-pulse rounded bg-muted" />
          <p className="text-base text-muted-foreground">{UI_COPY.home.loadingProfile}</p>
        </Card>
      </main>
    );
  }

  if (meQuery.error) {
    if (meQuery.error instanceof ApiError && meQuery.error.status === 401) {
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

  if (!me) return null;

  const isWizardRoute = pathname.startsWith('/asistente');
  const setupPending = !me.isSetupComplete;

  if (setupPending && me.role === 'admin' && !isWizardRoute) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col justify-center px-4 py-8">
        <Card className="space-y-3" aria-busy="true">
          <div className="h-5 w-44 animate-pulse rounded bg-muted" />
          <p className="text-base text-muted-foreground">{UI_COPY.home.loadingProfile}</p>
        </Card>
      </main>
    );
  }

  if (setupPending) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <header className="sticky top-0 z-30 border-b border-border bg-white/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/asistente"
                className="inline-flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-1 text-base font-bold tracking-tight text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="inline-flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <span>{UI_COPY.appName}</span>
              </Link>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{me.organizationName}</span>
                <Badge variant="info">{ROLE_LABELS[me.role]}</Badge>
              </div>
            </div>
            <Button
              variant="outline"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="text-sm"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{UI_COPY.auth.logoutButton}</span>
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8">
          {me.role !== 'admin' ? (
            <Card data-testid="setup-pending-waiting" className="mx-auto max-w-xl space-y-4 p-6">
              <div className="space-y-2">
                <h1 className="text-xl font-bold text-foreground">
                  {UI_COPY.setupWizard.waitingTitle}
                </h1>
                <p className="text-sm text-muted-foreground">
                  {UI_COPY.setupWizard.waitingDescription}
                </p>
              </div>
              <Button type="button" variant="outline" onClick={() => meQuery.refetch()}>
                <span>{UI_COPY.setupWizard.waitingRetryButton}</span>
              </Button>
            </Card>
          ) : (
            children(me)
          )}
        </main>
      </div>
    );
  }

  return (
    <SidebarShell
      me={me}
      pathname={pathname}
      homeHref={getDefaultHomeRoute(me.role)}
      navGroups={navGroups}
      canViewCashStatus={canAccessCash(me.role)}
      canQuickSale={me.role !== 'accountant'}
      isLoggingOut={isLoggingOut}
      onLogout={handleLogout}
    >
      {children(me)}
    </SidebarShell>
  );
}
