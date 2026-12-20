import { UI_COPY } from '@gestion-comercial/copy';
import {
  ArrowLeftRight,
  CalendarClock,
  CreditCard,
  FileBarChart2,
  Home,
  type LucideIcon,
  ReceiptText,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import type { MeResponse } from '../lib/api';

export interface NavItem {
  id: string;
  href: string;
  label: string;
  icon: LucideIcon;
  isActive: (pathname: string) => boolean;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface NavPermissions {
  canAccessConfig: (role: MeResponse['role']) => boolean;
  canAccessMovements: (role: MeResponse['role']) => boolean;
  canAccessCash: (role: MeResponse['role']) => boolean;
  canAccessPurchases: (role: MeResponse['role']) => boolean;
  canAccessDashboard: (role: MeResponse['role']) => boolean;
  canAccessPayables: (role: MeResponse['role']) => boolean;
  canAccessReports: (role: MeResponse['role']) => boolean;
  getDefaultHomeRoute: (role: MeResponse['role']) => string;
}

export function buildNavGroups(me: MeResponse, permissions: NavPermissions): NavGroup[] {
  const showDashboardHome = permissions.canAccessDashboard(me.role);
  const homeHref = permissions.getDefaultHomeRoute(me.role);
  const homeLabel = showDashboardHome ? UI_COPY.nav.dashboard : UI_COPY.nav.home;

  const operationsItems: NavItem[] = [
    {
      id: 'home',
      href: homeHref,
      label: homeLabel,
      icon: Home,
      isActive: (pathname) => pathname === '/' || pathname === '/resumen',
    },
    {
      id: 'sales',
      href: '/ventas',
      label: UI_COPY.nav.sales,
      icon: ReceiptText,
      isActive: (pathname) => pathname.startsWith('/ventas'),
    },
  ];

  if (permissions.canAccessPurchases(me.role)) {
    operationsItems.push({
      id: 'purchases',
      href: '/compras',
      label: UI_COPY.nav.purchases,
      icon: ShoppingBag,
      isActive: (pathname) => pathname.startsWith('/compras'),
    });
  }

  if (permissions.canAccessCash(me.role)) {
    operationsItems.push({
      id: 'cash',
      href: '/caja',
      label: UI_COPY.nav.cashBox,
      icon: Wallet,
      isActive: (pathname) => pathname.startsWith('/caja'),
    });
  }

  const treasuryItems: NavItem[] = [
    {
      id: 'receivables',
      href: '/por-cobrar',
      label: UI_COPY.nav.receivables,
      icon: CalendarClock,
      isActive: (pathname) => pathname.startsWith('/por-cobrar'),
    },
  ];

  if (permissions.canAccessPayables(me.role)) {
    treasuryItems.push({
      id: 'payables',
      href: '/por-pagar',
      label: UI_COPY.nav.payables,
      icon: CreditCard,
      isActive: (pathname) => pathname.startsWith('/por-pagar'),
    });
  }

  if (permissions.canAccessMovements(me.role)) {
    treasuryItems.push({
      id: 'movements',
      href: '/movimientos',
      label: UI_COPY.nav.movements,
      icon: ArrowLeftRight,
      isActive: (pathname) => pathname.startsWith('/movimientos'),
    });
  }

  const directoryItems: NavItem[] = [
    {
      id: 'customers',
      href: '/clientes',
      label: UI_COPY.nav.customers,
      icon: Users,
      isActive: (pathname) => pathname.startsWith('/clientes'),
    },
    {
      id: 'suppliers',
      href: '/proveedores',
      label: UI_COPY.nav.suppliers,
      icon: Truck,
      isActive: (pathname) => pathname.startsWith('/proveedores'),
    },
  ];

  const managementItems: NavItem[] = [];

  if (permissions.canAccessReports(me.role)) {
    managementItems.push({
      id: 'reports',
      href: '/reportes',
      label: UI_COPY.nav.reports,
      icon: FileBarChart2,
      isActive: (pathname) => pathname.startsWith('/reportes'),
    });
  }

  if (permissions.canAccessConfig(me.role)) {
    managementItems.push({
      id: 'config',
      href: '/configuracion',
      label: UI_COPY.nav.config,
      icon: Settings,
      isActive: (pathname) => pathname.startsWith('/configuracion'),
    });
  }

  const groups: NavGroup[] = [
    { id: 'operations', label: UI_COPY.nav.groupOperations, items: operationsItems },
    { id: 'treasury', label: UI_COPY.nav.groupTreasury, items: treasuryItems },
    { id: 'directory', label: UI_COPY.nav.groupDirectory, items: directoryItems },
    { id: 'management', label: UI_COPY.nav.groupManagement, items: managementItems },
  ];

  return groups.filter((group) => group.items.length > 0);
}

const SUBROUTE_LABELS: ReadonlyArray<{ match: (pathname: string) => boolean; label: string }> = [
  { match: (p) => p === '/clientes/nuevo', label: UI_COPY.customers.newButton },
  { match: (p) => p === '/proveedores/nuevo', label: UI_COPY.suppliers.newButton },
  { match: (p) => p === '/ventas/nueva', label: UI_COPY.nav.quickNewSale },
  {
    match: (p) => p.startsWith('/ventas/') && p !== '/ventas/nueva',
    label: UI_COPY.nav.detailSale,
  },
  { match: (p) => p === '/compras/nueva', label: UI_COPY.purchases.newButton },
  {
    match: (p) => p.startsWith('/compras/') && p !== '/compras/nueva',
    label: UI_COPY.nav.detailPurchase,
  },
  { match: (p) => p.startsWith('/reportes/'), label: UI_COPY.nav.detailReport },
  { match: (p) => p === '/configuracion/empresa', label: UI_COPY.nav.company },
  { match: (p) => p === '/configuracion/cuentas', label: UI_COPY.nav.accounts },
  { match: (p) => p === '/configuracion/formas-de-pago', label: UI_COPY.nav.paymentMethods },
  { match: (p) => p === '/configuracion/usuarios', label: UI_COPY.nav.users },
  { match: (p) => p === '/configuracion/comprobantes', label: UI_COPY.nav.vouchers },
  { match: (p) => p === '/configuracion/impuestos', label: UI_COPY.nav.taxes },
];

export function buildBreadcrumbs(pathname: string, groups: NavGroup[]): BreadcrumbItem[] {
  for (const group of groups) {
    for (const item of group.items) {
      if (item.isActive(pathname)) {
        const subroute = SUBROUTE_LABELS.find((entry) => entry.match(pathname));
        if (subroute) {
          return [
            { label: group.label },
            { label: item.label, href: item.href },
            { label: subroute.label },
          ];
        }
        return [{ label: group.label }, { label: item.label }];
      }
    }
  }
  return [{ label: UI_COPY.appName }];
}
