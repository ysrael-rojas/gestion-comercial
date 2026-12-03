import type { ReportDatePreset, ReportExportFormat, ReportType } from '@gestion-comercial/domain';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  CreditCard,
  Landmark,
  ReceiptText,
  Scale,
  ShoppingBag,
  Wallet,
} from 'lucide-react';

export interface ReportCatalogCard {
  slug: ReportType;
  primaryFormat: ReportExportFormat;
  defaultPreset: ReportDatePreset;
  icon: LucideIcon;
}

export const REPORT_CATALOG: ReportCatalogCard[] = [
  {
    slug: 'cash-today',
    primaryFormat: 'pdf',
    defaultPreset: 'today',
    icon: Wallet,
  },
  {
    slug: 'cash-flow',
    primaryFormat: 'xlsx',
    defaultPreset: 'this_month',
    icon: ArrowLeftRight,
  },
  {
    slug: 'receivables-aging',
    primaryFormat: 'xlsx',
    defaultPreset: 'this_month',
    icon: CalendarClock,
  },
  {
    slug: 'payables-aging',
    primaryFormat: 'xlsx',
    defaultPreset: 'this_month',
    icon: CreditCard,
  },
  {
    slug: 'sales-period',
    primaryFormat: 'xlsx',
    defaultPreset: 'this_month',
    icon: ReceiptText,
  },
  {
    slug: 'purchases-period',
    primaryFormat: 'xlsx',
    defaultPreset: 'this_month',
    icon: ShoppingBag,
  },
  {
    slug: 'igv-monthly',
    primaryFormat: 'pdf',
    defaultPreset: 'this_month',
    icon: Scale,
  },
  {
    slug: 'rent-advance',
    primaryFormat: 'pdf',
    defaultPreset: 'this_month',
    icon: Landmark,
  },
  {
    slug: 'income-statement',
    primaryFormat: 'pdf',
    defaultPreset: 'this_month',
    icon: BarChart3,
  },
];

export function isReportSlug(value: string): value is ReportType {
  return REPORT_CATALOG.some((item) => item.slug === value);
}

export function getReportCatalogItem(slug: ReportType): ReportCatalogCard {
  const found = REPORT_CATALOG.find((item) => item.slug === slug);
  if (found) {
    return found;
  }
  const fallback = REPORT_CATALOG[0];
  if (!fallback) {
    throw new Error('Report catalog is empty');
  }
  return fallback;
}
