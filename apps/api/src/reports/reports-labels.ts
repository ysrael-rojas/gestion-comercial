import {
  type AccountKind,
  type CounterpartyDocumentType,
  type Currency,
  type DocumentStatus,
  formatVoucherId,
  type LedgerDirection,
  type LedgerSourceType,
  Money,
  type ReportExportFormat,
  type ReportType,
  SUNAT_VOUCHER_TYPES,
  type VoucherType,
} from '@gestion-comercial/domain';

export const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  cash_box: 'Caja',
  bank: 'Banco',
  wallet: 'Yape o Plin',
  card: 'Tarjeta',
};

export const DOCUMENT_TYPE_LABELS: Record<CounterpartyDocumentType, string> = {
  '6': 'RUC',
  '1': 'DNI',
  '4': 'Carné de extranjería',
  '7': 'Pasaporte',
  '0': 'Sin documento',
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: 'Borrador',
  confirmed: 'Registrada',
  voided: 'Anulada',
};

export const LEDGER_DIRECTION_LABELS: Record<LedgerDirection, string> = {
  in: 'Entró',
  out: 'Salió',
};

export const LEDGER_SOURCE_LABELS: Record<LedgerSourceType, string> = {
  payment: 'Cobro o pago',
  cash_session: 'Apertura o cierre de caja',
  adjustment: 'Diferencia de caja',
  manual: 'Movimiento directo',
};

export const TAX_REGIME_LABELS: Record<string, string> = {
  nrus: 'Nuevo RUS (NRUS)',
  rer: 'Régimen Especial (RER)',
  mype_tributario: 'Régimen MYPE Tributario',
  general: 'Régimen General',
};

export const REPORT_METADATA: Record<
  ReportType,
  { title: string; subtitle: string; recommendedFormat: ReportExportFormat; fileSlug: string }
> = {
  'cash-today': {
    title: 'Caja de hoy',
    subtitle: '¿Cuánto entró y cuánto salió hoy?',
    recommendedFormat: 'pdf',
    fileSlug: 'caja-de-hoy',
  },
  'cash-flow': {
    title: 'Flujo de efectivo por cuenta',
    subtitle: '¿Cómo se movió la plata en caja, bancos y Yape o Plin?',
    recommendedFormat: 'xlsx',
    fileSlug: 'flujo-efectivo-por-cuenta',
  },
  'receivables-aging': {
    title: 'Lo que me deben',
    subtitle: '¿Quién no me pagó todavía y cuánto tiempo lleva vencido?',
    recommendedFormat: 'xlsx',
    fileSlug: 'lo-que-me-deben',
  },
  'payables-aging': {
    title: 'Lo que debo',
    subtitle: '¿A quién le tengo que pagar y qué está por vencer?',
    recommendedFormat: 'xlsx',
    fileSlug: 'lo-que-debo',
  },
  'sales-period': {
    title: 'Ventas del mes',
    subtitle: '¿Cuánto vendí y a quién le emití comprobantes?',
    recommendedFormat: 'xlsx',
    fileSlug: 'ventas-del-periodo',
  },
  'purchases-period': {
    title: 'Compras del mes',
    subtitle: '¿Cuánto gasté en mercadería y cuánto IGV descuenta?',
    recommendedFormat: 'xlsx',
    fileSlug: 'compras-del-periodo',
  },
  'igv-monthly': {
    title: 'IGV del mes',
    subtitle: '¿Cuánto le toca a SUNAT después de descontar tus compras válidas?',
    recommendedFormat: 'pdf',
    fileSlug: 'igv-del-mes',
  },
  'rent-advance': {
    title: 'Pago a cuenta de Renta',
    subtitle: '¿Cuánto corresponde adelantar este mes según tus ventas y la UIT vigente?',
    recommendedFormat: 'pdf',
    fileSlug: 'pago-a-cuenta-renta',
  },
  'income-statement': {
    title: 'Estado de resultados simplificado',
    subtitle: '¿Cuánto quedó entre tus ventas, tus compras y tus gastos?',
    recommendedFormat: 'pdf',
    fileSlug: 'estado-de-resultados',
  },
};

export function getVoucherTypeLabel(voucherType: VoucherType): string {
  return SUNAT_VOUCHER_TYPES[voucherType]?.label ?? 'Comprobante';
}

export function formatDocumentDisplay(
  voucherType: VoucherType,
  series: string | null,
  correlativo: number | null,
  internalNumber?: number,
): string {
  const label = getVoucherTypeLabel(voucherType);
  if (series && correlativo !== null) {
    return `${label} ${formatVoucherId(series, correlativo)}`;
  }
  if (internalNumber !== undefined) {
    return `${label} #${internalNumber}`;
  }
  return label;
}

export function formatMoneyDisplay(currency: Currency | 'PEN' | 'USD', amount: string): string {
  const symbol = currency === 'USD' ? 'US$' : 'S/';
  const normalized = Money.fromString(amount).toFixed();
  const [intPart = '0', decPart = '00'] = normalized.split('.');
  const isNegative = intPart.startsWith('-');
  const absInt = isNegative ? intPart.slice(1) : intPart;
  const grouped = absInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isNegative ? '-' : ''}${symbol} ${grouped}.${decPart}`;
}

export function formatLimaTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function sanitizeHumanNote(raw: string | null | undefined): string {
  if (!raw) {
    return '';
  }
  return raw
    .replace(UUID_PATTERN, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
