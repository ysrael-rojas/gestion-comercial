import type { AccountKind } from '../account.js';

/**
 * SUNAT Anexo 8 / Catálogo N.° 59 (verificado 2026-12-02) más billeteras digitales (Yape, Plin)
 * y código 013 reservado en docs/architecture.md para Fiado (crédito interno, Slice 9).
 */
export const PAYMENT_METHODS = [
  '001',
  '003',
  '005',
  '006',
  '007',
  '008',
  '009',
  '013',
  '014',
  'yape',
  'plin',
] as const;

export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_CONDITIONS = ['cash', 'credit'] as const;
export type PaymentCondition = (typeof PAYMENT_CONDITIONS)[number];

export const PAYMENT_DIRECTIONS = ['in', 'out'] as const;
export type PaymentDirection = (typeof PAYMENT_DIRECTIONS)[number];

export const OBLIGATION_KINDS = ['receivable', 'payable'] as const;
export type ObligationKind = (typeof OBLIGATION_KINDS)[number];

export const PAYMENT_KINDS = ['sale', 'purchase'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const OBLIGATION_STATUSES = ['pending', 'partial', 'settled'] as const;
export type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];

export const PAYMENT_STATUSES = ['settled', 'reversed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface PaymentMethodMetadata {
  code: PaymentMethod;
  defaultLabel: string;
  officialName: string;
  isCash: boolean;
  isBankingLawCompliant: boolean;
  isCreditDeferred: boolean;
  defaultRequiresReference: boolean;
  compatibleAccountKinds: readonly AccountKind[];
}

export const SUNAT_PAYMENT_METHODS: Record<PaymentMethod, PaymentMethodMetadata> = {
  '008': {
    code: '008',
    defaultLabel: 'Efectivo',
    officialName: 'Efectivo, por operaciones sin obligación de usar medio de pago',
    isCash: true,
    isBankingLawCompliant: false,
    isCreditDeferred: false,
    defaultRequiresReference: false,
    compatibleAccountKinds: ['cash_box'],
  },
  yape: {
    code: 'yape',
    defaultLabel: 'Yape',
    officialName: 'Billetera digital Yape (transferencia electrónica)',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: false,
    compatibleAccountKinds: ['wallet', 'bank'],
  },
  plin: {
    code: 'plin',
    defaultLabel: 'Plin',
    officialName: 'Billetera digital Plin (transferencia electrónica)',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: false,
    compatibleAccountKinds: ['wallet', 'bank'],
  },
  '005': {
    code: '005',
    defaultLabel: 'Tarjeta',
    officialName: 'Tarjeta de débito',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: true,
    compatibleAccountKinds: ['card', 'bank'],
  },
  '006': {
    code: '006',
    defaultLabel: 'Tarjeta de crédito',
    officialName: 'Tarjeta de crédito emitida en el país por empresa del sistema financiero',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: true,
    compatibleAccountKinds: ['card', 'bank'],
  },
  '003': {
    code: '003',
    defaultLabel: 'Transferencia',
    officialName: 'Transferencia de fondos',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: true,
    compatibleAccountKinds: ['bank'],
  },
  '001': {
    code: '001',
    defaultLabel: 'Depósito en cuenta',
    officialName: 'Depósito en cuenta',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: true,
    compatibleAccountKinds: ['bank'],
  },
  '007': {
    code: '007',
    defaultLabel: 'Cheque no negociable',
    officialName: 'Cheque con cláusula "No Negociable", "Intransferibles", "No a la Orden"',
    isCash: false,
    isBankingLawCompliant: true,
    isCreditDeferred: false,
    defaultRequiresReference: true,
    compatibleAccountKinds: ['bank'],
  },
  '009': {
    code: '009',
    defaultLabel: 'Efectivo (otros casos)',
    officialName: 'Efectivo, en los demás casos',
    isCash: true,
    isBankingLawCompliant: false,
    isCreditDeferred: false,
    defaultRequiresReference: false,
    compatibleAccountKinds: ['cash_box'],
  },
  '014': {
    code: '014',
    defaultLabel: 'Otros medios',
    officialName: 'Otros medios de pago',
    isCash: false,
    isBankingLawCompliant: false,
    isCreditDeferred: false,
    defaultRequiresReference: false,
    compatibleAccountKinds: ['cash_box', 'bank', 'wallet', 'card'],
  },
  '013': {
    code: '013',
    defaultLabel: 'Fiado',
    officialName: 'Opciones de crédito interno (diferido a venta al crédito)',
    isCash: false,
    isBankingLawCompliant: false,
    isCreditDeferred: true,
    defaultRequiresReference: false,
    compatibleAccountKinds: [],
  },
};

export interface DefaultPaymentMethodConfig {
  method: PaymentMethod;
  isEnabled: boolean;
  displayOrder: number;
  requiresReference: boolean;
  labelOverride: string | null;
}

export const DEFAULT_PAYMENT_METHOD_CONFIGS: readonly DefaultPaymentMethodConfig[] = [
  {
    method: '008',
    isEnabled: true,
    displayOrder: 1,
    requiresReference: false,
    labelOverride: null,
  },
  {
    method: 'yape',
    isEnabled: true,
    displayOrder: 2,
    requiresReference: false,
    labelOverride: null,
  },
  {
    method: 'plin',
    isEnabled: true,
    displayOrder: 3,
    requiresReference: false,
    labelOverride: null,
  },
  { method: '005', isEnabled: true, displayOrder: 4, requiresReference: true, labelOverride: null },
  { method: '003', isEnabled: true, displayOrder: 5, requiresReference: true, labelOverride: null },
  {
    method: '006',
    isEnabled: false,
    displayOrder: 6,
    requiresReference: true,
    labelOverride: null,
  },
  {
    method: '001',
    isEnabled: false,
    displayOrder: 7,
    requiresReference: true,
    labelOverride: null,
  },
  {
    method: '007',
    isEnabled: false,
    displayOrder: 8,
    requiresReference: true,
    labelOverride: null,
  },
  {
    method: '009',
    isEnabled: false,
    displayOrder: 9,
    requiresReference: false,
    labelOverride: null,
  },
  {
    method: '014',
    isEnabled: false,
    displayOrder: 10,
    requiresReference: false,
    labelOverride: null,
  },
  {
    method: '013',
    isEnabled: false,
    displayOrder: 11,
    requiresReference: false,
    labelOverride: null,
  },
];

export function isCashPaymentMethod(method: PaymentMethod): boolean {
  return SUNAT_PAYMENT_METHODS[method].isCash;
}

export function isBankingLawCompliantMethod(method: PaymentMethod): boolean {
  return SUNAT_PAYMENT_METHODS[method].isBankingLawCompliant;
}

export function isCreditPaymentMethod(method: PaymentMethod): boolean {
  return SUNAT_PAYMENT_METHODS[method].isCreditDeferred;
}

export function getDefaultPaymentMethodLabel(method: PaymentMethod): string {
  return SUNAT_PAYMENT_METHODS[method].defaultLabel;
}

export function getEffectivePaymentMethodLabel(
  method: PaymentMethod,
  labelOverride?: string | null,
): string {
  const trimmed = labelOverride?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : getDefaultPaymentMethodLabel(method);
}

export function getCompatibleAccountKinds(method: PaymentMethod): readonly AccountKind[] {
  return SUNAT_PAYMENT_METHODS[method].compatibleAccountKinds;
}
