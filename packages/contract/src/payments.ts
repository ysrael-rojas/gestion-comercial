import {
  OBLIGATION_KINDS,
  OBLIGATION_STATUSES,
  PAYMENT_DIRECTIONS,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { CurrencySchema, LedgerEntrySchema, PositiveMoneyStringSchema } from './accounts.js';
import { DocumentStatusSchema } from './common.js';
import { IsoDateSchema, LegalThresholdSchema, VoucherTypeSchema } from './config.js';
import { PaymentReceiptSchema } from './payment-receipts.js';

export const PaymentMethodSchema = z.enum(PAYMENT_METHODS);
export const PaymentDirectionSchema = z.enum(PAYMENT_DIRECTIONS);
export const ObligationKindSchema = z.enum(OBLIGATION_KINDS);
export const PaymentKindSchema = z.enum(PAYMENT_KINDS);
export const ObligationStatusSchema = z.enum(OBLIGATION_STATUSES);
export const PaymentStatusSchema = z.enum(PAYMENT_STATUSES);

export const PaymentMethodConfigItemSchema = z.object({
  id: z.string().uuid(),
  method: PaymentMethodSchema,
  defaultLabel: z.string(),
  effectiveLabel: z.string(),
  isEnabled: z.boolean(),
  displayOrder: z.number().int(),
  requiresReference: z.boolean(),
  labelOverride: z.string().nullable(),
  isCash: z.boolean(),
  isBankingLawCompliant: z.boolean(),
  isCreditDeferred: z.boolean(),
  hasCompatibleAccount: z.boolean(),
  compatibleAccountName: z.string().nullable(),
});

export const ActiveLegalThresholdSummarySchema = z.object({
  bankingLawPen: LegalThresholdSchema.nullable(),
  bankingLawUsd: LegalThresholdSchema.nullable(),
  unidentifiedBoletaPen: LegalThresholdSchema.nullable(),
});

export const PaymentMethodsSetupStatusSchema = z.object({
  hasActiveCashBox: z.boolean(),
  hasActiveBoletaSeries: z.boolean(),
  hasActiveFacturaSeries: z.boolean(),
});

export const PaymentMethodsConfigResponseSchema = z.object({
  items: z.array(PaymentMethodConfigItemSchema),
  thresholds: ActiveLegalThresholdSummarySchema,
  setupStatus: PaymentMethodsSetupStatusSchema,
  canEdit: z.boolean(),
});

export const UpdatePaymentMethodConfigEntrySchema = z.object({
  method: PaymentMethodSchema,
  isEnabled: z.boolean(),
  displayOrder: z.coerce.number().int().min(1).max(1000),
  requiresReference: z.boolean(),
  labelOverride: z
    .union([z.string().trim().max(40, 'La etiqueta no puede superar 40 caracteres.'), z.null()])
    .optional(),
});

export const UpdatePaymentMethodsConfigBodySchema = z
  .object({
    items: z
      .array(UpdatePaymentMethodConfigEntrySchema)
      .min(1, 'Debes enviar al menos una forma de pago.')
      .max(20),
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < data.items.length; i += 1) {
      const entry = data.items[i];
      if (!entry) continue;
      if (seen.has(entry.method)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items', i, 'method'],
          message: 'No puedes repetir la misma forma de pago.',
        });
      }
      seen.add(entry.method);

      if (entry.method === '013' && entry.isEnabled) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['items', i, 'isEnabled'],
          message: 'El cobro al fiado en cuotas estará disponible en una próxima actualización.',
        });
      }
    }
  });

const OptionalTrimmedText = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const PaymentObligationSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  kind: ObligationKindSchema,
  saleId: z.string().uuid().nullable(),
  purchaseId: z.string().uuid().nullable(),
  dueDate: IsoDateSchema,
  expectedAmount: z.string(),
  settledAmount: z.string(),
  remainingAmount: z.string(),
  status: ObligationStatusSchema,
  createdAt: z.string(),
  createdBy: z.string().uuid(),
});

export const PaymentSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  direction: PaymentDirectionSchema,
  kind: PaymentKindSchema,
  saleId: z.string().uuid().nullable(),
  purchaseId: z.string().uuid().nullable(),
  counterpartyId: z.string().uuid().nullable().optional(),
  receiptId: z.string().uuid().nullable(),
  receiptNumber: z.string().nullable(),
  accountId: z.string().uuid(),
  accountName: z.string(),
  method: PaymentMethodSchema,
  methodLabel: z.string(),
  referenceNumber: z.string().nullable(),
  amount: z.string(),
  currency: CurrencySchema,
  exchangeRate: z.string().nullable(),
  paymentDate: IsoDateSchema,
  status: PaymentStatusSchema,
  note: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  createdByName: z.string(),
});

export const PaymentAllocationSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  paymentId: z.string().uuid(),
  obligationId: z.string().uuid(),
  allocatedAmount: z.string(),
  createdAt: z.string(),
});

export const ListPaymentsQuerySchema = z.object({
  saleId: z.string().uuid().optional(),
  purchaseId: z.string().uuid().optional(),
  direction: PaymentDirectionSchema.optional(),
  status: PaymentStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
});

export const ListPaymentsResponseSchema = z.object({
  items: z.array(PaymentSchema),
  nextCursor: z.string().nullable(),
});

export const PaymentPartInputSchema = z
  .object({
    method: PaymentMethodSchema,
    amount: PositiveMoneyStringSchema,
    referenceNumber: OptionalTrimmedText,
    accountId: z.string().uuid().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.method === '013') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['method'],
        message: 'Elige una forma de pago real (Efectivo, Yape, Plin, tarjeta o banco).',
      });
    }
  });

export const CreatePaymentBodySchema = z
  .object({
    saleId: z.string().uuid('Selecciona una venta válida.'),
    method: PaymentMethodSchema.optional(),
    amount: PositiveMoneyStringSchema.optional(),
    referenceNumber: OptionalTrimmedText,
    accountId: z.string().uuid().optional(),
    parts: z.array(PaymentPartInputSchema).min(1).max(5).optional(),
    paymentDate: IsoDateSchema.optional(),
    cashTendered: PositiveMoneyStringSchema.optional(),
    note: OptionalTrimmedText,
  })
  .superRefine((data, ctx) => {
    if (!data.parts || data.parts.length === 0) {
      if (!data.method) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['method'],
          message: 'Elige un medio de pago o agrega al menos una parte.',
        });
      }
      if (!data.amount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount'],
          message: 'Ingresa el monto a registrar.',
        });
      }
      if (data.method === '013') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['method'],
          message: 'Elige una forma de pago real (Efectivo, Yape, Plin, tarjeta o banco).',
        });
      }
    }
  });

export const CreatePaymentResponseSchema = z.object({
  payment: PaymentSchema,
  payments: z.array(PaymentSchema),
  obligation: PaymentObligationSchema,
  allocation: PaymentAllocationSchema,
  ledgerEntry: LedgerEntrySchema,
  receipt: PaymentReceiptSchema,
});

export const ReversePaymentBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const ReversePaymentResponseSchema = z.object({
  payment: PaymentSchema,
  obligation: PaymentObligationSchema,
  ledgerEntry: LedgerEntrySchema,
});

export const SellerTodayPaymentStatusSchema = z.enum([
  'paid',
  'partial',
  'pending',
  'reversed',
  'voided',
]);

export const SellerTodaySaleItemSchema = z.object({
  id: z.string().uuid(),
  voucherType: VoucherTypeSchema,
  voucherNumber: z.string().nullable(),
  customerName: z.string(),
  total: z.string(),
  currency: CurrencySchema,
  totalPen: z.string(),
  status: DocumentStatusSchema,
  paymentStatus: SellerTodayPaymentStatusSchema,
  paymentMethodLabel: z.string().nullable(),
  createdAt: z.string(),
});

export const SellerTodayResponseSchema = z.object({
  businessDate: IsoDateSchema,
  asOf: z.string(),
  hoyCobrePen: z.string(),
  salesCountToday: z.number().int(),
  recentSales: z.array(SellerTodaySaleItemSchema),
});

export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;
export type PaymentDirection = z.infer<typeof PaymentDirectionSchema>;
export type ObligationKind = z.infer<typeof ObligationKindSchema>;
export type PaymentKind = z.infer<typeof PaymentKindSchema>;
export type ObligationStatus = z.infer<typeof ObligationStatusSchema>;
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;
export type PaymentMethodConfigItem = z.infer<typeof PaymentMethodConfigItemSchema>;
export type ActiveLegalThresholdSummary = z.infer<typeof ActiveLegalThresholdSummarySchema>;
export type PaymentMethodsSetupStatus = z.infer<typeof PaymentMethodsSetupStatusSchema>;
export type PaymentMethodsConfigResponse = z.infer<typeof PaymentMethodsConfigResponseSchema>;
export type UpdatePaymentMethodConfigEntry = z.infer<typeof UpdatePaymentMethodConfigEntrySchema>;
export type UpdatePaymentMethodsConfigBody = z.infer<typeof UpdatePaymentMethodsConfigBodySchema>;
export type PaymentObligation = z.infer<typeof PaymentObligationSchema>;
export type Payment = z.infer<typeof PaymentSchema>;
export type PaymentAllocation = z.infer<typeof PaymentAllocationSchema>;
export type ListPaymentsQuery = z.infer<typeof ListPaymentsQuerySchema>;
export type ListPaymentsResponse = z.infer<typeof ListPaymentsResponseSchema>;
export type PaymentPartInput = z.infer<typeof PaymentPartInputSchema>;
export type CreatePaymentBody = z.infer<typeof CreatePaymentBodySchema>;
export type CreatePaymentResponse = z.infer<typeof CreatePaymentResponseSchema>;
export type ReversePaymentBody = z.infer<typeof ReversePaymentBodySchema>;
export type ReversePaymentResponse = z.infer<typeof ReversePaymentResponseSchema>;
export type SellerTodayPaymentStatus = z.infer<typeof SellerTodayPaymentStatusSchema>;
export type SellerTodaySaleItem = z.infer<typeof SellerTodaySaleItemSchema>;
export type SellerTodayResponse = z.infer<typeof SellerTodayResponseSchema>;
