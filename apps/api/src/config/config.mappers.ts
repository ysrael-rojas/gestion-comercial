import type {
  LegalThreshold,
  OrganizationConfigResponse,
  TaxRate,
  VoucherSeries,
} from '@gestion-comercial/contract';
import type {
  LegalThresholdRow,
  OrganizationRow,
  TaxRateRow,
  VoucherSeriesRow,
} from '@gestion-comercial/db';
import { nextCorrelativo } from '@gestion-comercial/domain';

export function mapOrganizationConfig(row: OrganizationRow): OrganizationConfigResponse {
  return {
    id: row.id,
    legalName: row.legalName,
    tradeName: row.tradeName ?? null,
    ruc: row.ruc,
    taxRegime: row.taxRegime,
    establishmentCode: row.establishmentCode,
    economicActivity: row.economicActivity ?? null,
    address: row.address ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    logoUrl: row.logoUrl ?? null,
    defaultVoucherType: row.defaultVoucherType,
    isSetupComplete: row.isSetupComplete,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export function mapVoucherSeries(row: VoucherSeriesRow): VoucherSeries {
  return {
    id: row.id,
    organizationId: row.organizationId,
    voucherType: row.voucherType,
    series: row.series.trim(),
    numberingMode: row.numberingMode,
    startingCorrelativo: row.startingCorrelativo,
    lastUsedCorrelativo: row.lastUsedCorrelativo,
    nextCorrelativo: nextCorrelativo(row.lastUsedCorrelativo, row.startingCorrelativo),
    validFrom: row.validFrom,
    validTo: row.validTo ?? null,
    isDefault: row.isDefault,
    isActive: row.validTo === null,
    externalSystem: row.externalSystem ?? null,
    notes: row.notes ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export function mapTaxRate(row: TaxRateRow): TaxRate {
  const numericRate = Number.parseFloat(row.rate);
  const pct = Number.isFinite(numericRate)
    ? (numericRate * 100).toFixed(2).replace(/\.00$/, '')
    : row.rate;

  return {
    id: row.id,
    kind: row.kind,
    rate: row.rate,
    percentageLabel: `${pct}%`,
    validFrom: row.validFrom,
    validTo: row.validTo ?? null,
    legalReference: row.legalReference ?? null,
    isActive: row.validTo === null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function mapLegalThreshold(row: LegalThresholdRow): LegalThreshold {
  return {
    id: row.id,
    kind: row.kind,
    amount: row.amount,
    currency: row.currency === 'USD' ? 'USD' : 'PEN',
    validFrom: row.validFrom,
    validTo: row.validTo ?? null,
    legalReference: row.legalReference ?? null,
    isActive: row.validTo === null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function previousCalendarDay(isoDate: string): string {
  const [yearRaw, monthRaw, dayRaw] = isoDate.split('-');
  const date = new Date(Date.UTC(Number(yearRaw), Number(monthRaw) - 1, Number(dayRaw)));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export function isPgUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const direct = (err as { code?: unknown }).code;
  if (direct === '23505') {
    return true;
  }
  const cause = (err as { cause?: { code?: unknown } }).cause;
  return cause?.code === '23505';
}
