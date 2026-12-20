'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Badge, Button } from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import { Building2, ChevronLeft, ChevronRight, LogOut, Menu, Plus, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { fetchCurrentCashSession, type MeResponse } from '../lib/api';
import { buildBreadcrumbs, type NavGroup } from './nav-items';

const STORAGE_KEY = 'gc_sidebar_collapsed';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'GC';
  if (parts.length === 1) return (parts[0] ?? 'GC').slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

interface SidebarShellProps {
  me: MeResponse;
  pathname: string;
  homeHref: string;
  navGroups: NavGroup[];
  canViewCashStatus: boolean;
  canQuickSale: boolean;
  isLoggingOut: boolean;
  onLogout: () => void;
  children: React.ReactNode;
}

/** Diseño A: Ejecutivo Claro (Financial Trust) — pulido */
export function SidebarShell({
  me,
  pathname,
  homeHref,
  navGroups,
  canViewCashStatus,
  canQuickSale,
  isLoggingOut,
  onLogout,
  children,
}: SidebarShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const cashSessionQuery = useQuery({
    queryKey: ['cash-sessions', 'current'],
    queryFn: () => fetchCurrentCashSession(),
    enabled: canViewCashStatus,
    staleTime: 30_000,
  });

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        const target = event.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }
        event.preventDefault();
        setCollapsed((prev) => {
          const next = !prev;
          try {
            window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
          } catch {
            // ignore storage errors
          }
          return next;
        });
      } else if (event.key === 'Escape' && mobileOpen) {
        setMobileOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close drawer when route changes
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  const breadcrumbs = buildBreadcrumbs(pathname, navGroups);
  const currentBreadcrumb = breadcrumbs[breadcrumbs.length - 1]?.label ?? UI_COPY.appName;
  const hasOpenCash = Boolean(cashSessionQuery.data?.session);
  const initials = getInitials(me.organizationName);
  const showQuickSale = canQuickSale && pathname !== '/ventas/nueva';

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Barra lateral"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={`relative sticky top-0 z-40 hidden h-screen shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 ease-out lg:flex ${
          collapsed ? 'w-[74px]' : 'w-[260px]'
        }`}
      >
        {/* Fixed-position collapse button on border (zero vertical jump) */}
        <button
          type="button"
          data-testid="sidebar-collapse-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? UI_COPY.nav.expandSidebar : UI_COPY.nav.collapseSidebar}
          title={collapsed ? UI_COPY.nav.expandSidebar : UI_COPY.nav.collapseSidebar}
          onClick={toggleCollapsed}
          className="absolute top-3.5 -right-3.5 z-50 inline-flex size-7 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs transition-colors hover:border-primary hover:bg-primary/5 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
        >
          {collapsed ? (
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        {/* Clean h-14 header aligned with topbar (no repeated org name) */}
        <div
          className={`flex h-14 shrink-0 items-center border-b border-border ${
            collapsed ? 'justify-center px-2' : 'px-4'
          }`}
        >
          <Link
            href={homeHref}
            title={collapsed ? UI_COPY.appName : undefined}
            className={`flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring ${
              collapsed ? 'justify-center px-1' : 'px-1.5 pr-2'
            }`}
          >
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
              <Building2 className="h-4 w-4" aria-hidden="true" />
            </span>
            {!collapsed ? (
              <span className="truncate text-sm font-bold tracking-tight text-foreground">
                {UI_COPY.appName}
              </span>
            ) : null}
          </Link>
        </div>

        {/* Navigation tuned so all 11 items fit comfortably at 1280x800 */}
        <nav
          aria-label="Navegación principal"
          className={`flex-1 py-2.5 ${
            collapsed ? 'space-y-1 overflow-visible px-2' : 'space-y-2.5 overflow-y-auto px-2.5'
          }`}
        >
          {navGroups.map((group, groupIndex) => (
            <div key={group.id} className="space-y-0.5">
              {!collapsed ? (
                <p className="px-3 pb-0.5 text-[10px] font-semibold tracking-wider text-muted-foreground/85 uppercase">
                  {group.label}
                </p>
              ) : groupIndex > 0 ? (
                <div className="mx-3 my-1.5 h-px bg-border" aria-hidden="true" />
              ) : null}

              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.isActive(pathname);
                  return (
                    <li key={item.id} className="group relative">
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        aria-label={collapsed ? item.label : undefined}
                        className={`relative flex cursor-pointer items-center rounded-lg text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                          collapsed
                            ? 'mx-auto size-10 justify-center px-0'
                            : 'min-h-11 gap-2.5 px-3 lg:min-h-9'
                        } ${
                          active
                            ? 'bg-primary/10 font-semibold text-primary'
                            : 'font-medium text-muted-foreground hover:bg-muted hover:text-foreground'
                        }`}
                      >
                        {active && !collapsed ? (
                          <span
                            aria-hidden="true"
                            className="absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full bg-primary"
                          />
                        ) : null}
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {!collapsed ? <span className="truncate">{item.label}</span> : null}
                      </Link>

                      {collapsed ? (
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute top-1/2 left-full z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100"
                        >
                          {item.label}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Single source of truth for organization, role & logout on desktop */}
        <div className="shrink-0 border-t border-border bg-muted/25 p-2.5">
          {!collapsed ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2.5 px-1">
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">
                  {initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {me.organizationName}
                  </p>
                  <div className="mt-0.5">
                    <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                      {ROLE_LABELS[me.role]}
                    </Badge>
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={onLogout}
                disabled={isLoggingOut}
                className="w-full justify-center"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{UI_COPY.auth.logoutButton}</span>
              </Button>
            </div>
          ) : (
            <div className="group relative flex justify-center">
              <Button
                variant="outline"
                size="icon"
                onClick={onLogout}
                disabled={isLoggingOut}
                aria-label={UI_COPY.auth.logoutButton}
                className="size-10"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </Button>
              <span
                role="tooltip"
                className="pointer-events-none absolute top-1/2 left-full z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100"
              >
                {UI_COPY.auth.logoutButton}
              </span>
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label={UI_COPY.nav.closeMenu}
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 h-full w-full cursor-pointer bg-slate-950/45 backdrop-blur-[1px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Menú de navegación"
            data-testid="mobile-menu-drawer"
            className="relative flex h-full w-[280px] max-w-[calc(100vw-3rem)] flex-col border-r border-border bg-card shadow-xl"
          >
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <Building2 className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="truncate text-sm font-bold text-foreground">
                  {UI_COPY.appName}
                </span>
              </div>
              <button
                type="button"
                aria-label={UI_COPY.nav.closeMenu}
                onClick={() => setMobileOpen(false)}
                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {showQuickSale ? (
              <div className="shrink-0 px-3 pt-3">
                <Link
                  href="/ventas/nueva"
                  className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.nav.quickNewSale}</span>
                </Link>
              </div>
            ) : null}

            <nav
              aria-label="Navegación móvil"
              className="flex-1 space-y-3 overflow-y-auto px-2.5 py-3"
            >
              {navGroups.map((group) => (
                <div key={group.id} className="space-y-0.5">
                  <p className="px-3 pb-0.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    {group.label}
                  </p>
                  <ul className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = item.isActive(pathname);
                      return (
                        <li key={item.id}>
                          <Link
                            href={item.href}
                            aria-current={active ? 'page' : undefined}
                            className={`relative flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                              active
                                ? 'bg-primary/10 font-semibold text-primary'
                                : 'font-medium text-muted-foreground hover:bg-muted hover:text-foreground'
                            }`}
                          >
                            {active ? (
                              <span
                                aria-hidden="true"
                                className="absolute top-2 bottom-2 left-0 w-1 rounded-r-full bg-primary"
                              />
                            ) : null}
                            <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{item.label}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </nav>

            <div className="shrink-0 space-y-2 border-t border-border bg-muted/25 p-3">
              <div className="flex items-center gap-2.5 px-1">
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-bold text-primary">
                  {initials}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {me.organizationName}
                  </p>
                  <div className="mt-0.5">
                    <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                      {ROLE_LABELS[me.role]}
                    </Badge>
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                onClick={onLogout}
                disabled={isLoggingOut}
                className="w-full justify-center text-sm"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.auth.logoutButton}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/95 px-4 backdrop-blur-md lg:px-6">
          {/* Left: mobile menu trigger + hierarchical breadcrumb */}
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              data-testid="mobile-menu-open"
              aria-label={UI_COPY.nav.openMenu}
              onClick={() => setMobileOpen(true)}
              className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <nav aria-label="Ruta actual" className="min-w-0">
              <span className="block truncate text-sm font-semibold text-foreground sm:hidden">
                {currentBreadcrumb}
              </span>
              <ol className="hidden min-w-0 items-center gap-1.5 text-sm sm:flex">
                {breadcrumbs.map((crumb, index) => {
                  const isLast = index === breadcrumbs.length - 1;
                  return (
                    <li
                      key={crumb.href ?? crumb.label}
                      className="flex min-w-0 items-center gap-1.5"
                    >
                      {index > 0 ? (
                        <ChevronRight
                          className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
                          aria-hidden="true"
                        />
                      ) : null}
                      {crumb.href && !isLast ? (
                        <Link
                          href={crumb.href}
                          className="truncate font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {crumb.label}
                        </Link>
                      ) : (
                        <span
                          aria-current={isLast ? 'page' : undefined}
                          className={`truncate ${
                            isLast
                              ? 'font-semibold text-foreground'
                              : 'font-medium text-muted-foreground'
                          }`}
                        >
                          {crumb.label}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </nav>
          </div>

          {/* Right: live cash status + quick new sale CTA + compact mobile logout */}
          <div className="flex shrink-0 items-center gap-2">
            {canViewCashStatus && cashSessionQuery.isSuccess ? (
              <Link
                href="/caja"
                data-testid="topbar-cash-status"
                className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                  hasOpenCash
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80'
                    : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100/80'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`size-2 rounded-full ${
                    hasOpenCash ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
                <span className="whitespace-nowrap">
                  {hasOpenCash ? UI_COPY.nav.cashStatusOpen : UI_COPY.nav.cashStatusClosed}
                </span>
              </Link>
            ) : null}

            {showQuickSale ? (
              <Link
                href="/ventas/nueva"
                data-testid="topbar-new-sale-link"
                className="hidden h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring sm:inline-flex"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span className="whitespace-nowrap">{UI_COPY.nav.quickNewSale}</span>
              </Link>
            ) : null}

            <button
              type="button"
              onClick={onLogout}
              disabled={isLoggingOut}
              aria-label={UI_COPY.auth.logoutButton}
              title={UI_COPY.auth.logoutButton}
              className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 lg:hidden"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
