export const VOUCHER_TYPES = ['01', '03', '07', '08', '12'] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

export const DOCUMENT_STATUSES = ['draft', 'confirmed', 'voided'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_ORIGINS = ['this_system', 'external'] as const;
export type DocumentOrigin = (typeof DOCUMENT_ORIGINS)[number];

export const SUNAT_STATUSES = [
  'not_applicable',
  'pending',
  'accepted',
  'observed',
  'rejected',
  'voided',
] as const;
export type SunatStatus = (typeof SUNAT_STATUSES)[number];

export interface SunatVoucherTypeMetadata {
  code: VoucherType;
  label: string;
  shortLabel: string;
  requiresRuc: boolean;
}

export const SUNAT_VOUCHER_TYPES: Record<VoucherType, SunatVoucherTypeMetadata> = {
  '01': {
    code: '01',
    label: 'Factura',
    shortLabel: 'Factura',
    requiresRuc: true,
  },
  '03': {
    code: '03',
    label: 'Boleta de venta',
    shortLabel: 'Boleta',
    requiresRuc: false,
  },
  '07': {
    code: '07',
    label: 'Nota de crédito',
    shortLabel: 'Nota de crédito',
    requiresRuc: false,
  },
  '08': {
    code: '08',
    label: 'Nota de débito',
    shortLabel: 'Nota de débito',
    requiresRuc: false,
  },
  '12': {
    code: '12',
    label: 'Ticket',
    shortLabel: 'Ticket',
    requiresRuc: false,
  },
};
