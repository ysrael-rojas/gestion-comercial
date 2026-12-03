'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Alert, Badge, Button, Card } from '@gestion-comercial/ui-web';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Banknote,
  Building2,
  CalendarClock,
  CreditCard,
  FileBarChart2,
  Home,
  LogOut,
  ReceiptText,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError, fetchCurrentUser, type MeResponse } from '../lib/api';
import { authClient } from '../lib/auth-client';

export function canAccessConfig(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'accountant';
}

export function canAccessMovements(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'cashier' || role === 'accountant';
}

export function canCollectSales(role: MeResponse['role']): boolean {
  return role === 'admin' || role === 'cashier' || role === 'seller';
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

  const me = meQuery.data;
  if (!me) return null;

  const showConfigLink = canAccessConfig(me.role);
  const showMovementsLink = canAccessMovements(me.role);
  const showCollectLink = canCollectSales(me.role);
  const showPayablesLink = canAccessPayables(me.role);
  const showPurchasesLink = canAccessPurchases(me.role);
  const showCashLink = canAccessCash(me.role);
  const showReportsLink = canAccessReports(me.role);
  const showDashboardHome = canAccessDashboard(me.role);
  const homeHref = getDefaultHomeRoute(me.role);
  const homeLabel = showDashboardHome ? UI_COPY.nav.dashboard : UI_COPY.nav.home;
  const isHome = pathname === '/' || pathname === '/resumen';
  const isCollect = pathname.startsWith('/cobrar');
  const isReceivables = pathname.startsWith('/por-cobrar');
  const isPayables = pathname.startsWith('/por-pagar');
  const isCash = pathname.startsWith('/caja');
  const isSales = pathname.startsWith('/ventas');
  const isPurchases = pathname.startsWith('/compras');
  const isSellerHomeMobileCompact = me.role === 'seller' && pathname === '/';
  const isCustomers = pathname.startsWith('/clientes');
  const isSuppliers = pathname.startsWith('/proveedores');
  const isMovements = pathname.startsWith('/movimientos');
  const isReports = pathname.startsWith('/reportes');
  const isConfig = pathname.startsWith('/configuracion');

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start sm:gap-3">
            <Link
              href={homeHref}
              className="inline-flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-1 text-base font-bold tracking-tight text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring sm:text-lg"
            >
              <span className="inline-flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Building2 className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>{UI_COPY.appName}</span>
            </Link>
            {!isHome ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{me.organizationName}</span>
                <Badge variant="info">{ROLE_LABELS[me.role]}</Badge>
              </div>
            ) : null}
            {isSellerHomeMobileCompact ? (
              <Button
                variant="outline"
                onClick={handleLogout}
                disabled={isLoggingOut}
                className="text-sm sm:hidden"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.auth.logoutButton}</span>
              </Button>
            ) : null}
          </div>

          <div
            className={`flex-wrap items-center gap-2 sm:justify-end ${
              isSellerHomeMobileCompact ? 'hidden sm:flex' : 'flex'
            }`}
          >
            <nav aria-label="Navegación principal" className="flex flex-wrap items-center gap-2">
              <Link
                href={homeHref}
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  isHome
                    ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                <Home className="h-4 w-4" aria-hidden="true" />
                <span>{homeLabel}</span>
              </Link>

              {showCollectLink ? (
                <Link
                  href="/cobrar"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isCollect
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <Banknote className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.collect}</span>
                </Link>
              ) : null}

              <Link
                href="/por-cobrar"
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  isReceivables
                    ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                <CalendarClock className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.nav.receivables}</span>
              </Link>

              {showPayablesLink ? (
                <Link
                  href="/por-pagar"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isPayables
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.payables}</span>
                </Link>
              ) : null}

              <Link
                href="/ventas"
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  isSales
                    ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                <ReceiptText className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.nav.sales}</span>
              </Link>

              {showPurchasesLink ? (
                <Link
                  href="/compras"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isPurchases
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.purchases}</span>
                </Link>
              ) : null}

              <Link
                href="/clientes"
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  isCustomers
                    ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.nav.customers}</span>
              </Link>

              <Link
                href="/proveedores"
                className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  isSuppliers
                    ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                    : 'border-border bg-card text-foreground hover:bg-muted'
                }`}
              >
                <Truck className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.nav.suppliers}</span>
              </Link>

              {showMovementsLink ? (
                <Link
                  href="/movimientos"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isMovements
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.movements}</span>
                </Link>
              ) : null}

              {showCashLink ? (
                <Link
                  href="/caja"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isCash
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <Wallet className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.cashBox}</span>
                </Link>
              ) : null}

              {showReportsLink ? (
                <Link
                  href="/reportes"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isReports
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <FileBarChart2 className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.reports}</span>
                </Link>
              ) : null}

              {showConfigLink ? (
                <Link
                  href="/configuracion"
                  className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isConfig
                      ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  }`}
                >
                  <Settings className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.config}</span>
                </Link>
              ) : null}
            </nav>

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
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8">{children(me)}</main>
    </div>
  );
}
