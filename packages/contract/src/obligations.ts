import { z } from 'zod';
import { CurrencySchema, LedgerEntrySchema, PositiveMoneyStringSchema } from './accounts.js';
import { CursorPageQuerySchema, SortDirSchema } from './common.js';
import { IsoDateSchema, VoucherTypeSchema } from './config.js';
import { PaymentReceiptSchema } from './payment-receipts.js';
import {
  ObligationKindSchema,
  ObligationStatusSchema,
  PaymentAllocationSchema,
  PaymentMethodSchema,
  PaymentObligationSchema,
  PaymentSchema,
  PaymentStatusSchema,
} from './payments.js';

const OptionalTrimmedText = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const InstallmentInputSchema = z.object({
  dueDate: IsoDateSchema,
  amount: PositiveMoneyStringSchema,
});

export const ObligationPaymentSummarySchema = z.object({
  id: z.string().uuid(),
  paymentId: z.string().uuid(),
  receiptId: z.string().uuid().nullable(),
  receiptNumber: z.string().nullable(),
  allocatedAmount: z.string(),
  paymentAmount: z.string(),
  method: PaymentMethodSchema,
  methodLabel: z.string(),
  referenceNumber: z.string().nullable(),
  accountName: z.string(),
  paymentDate: IsoDateSchema,
  status: PaymentStatusSchema,
  createdAt: z.string(),
  createdByName: z.string(),
});

export const ObligationListItemSchema = z.object({
  id: z.string().uuid(),
  kind: ObligationKindSchema,
  status: ObligationStatusSchema,
  dueDate: IsoDateSchema,
  isOverdue: z.boolean(),
  daysOverdue: z.number().int().nonnegative(),
  expectedAmount: z.string(),
  paidAmount: z.string(),
  remainingAmount: z.string(),
  currency: CurrencySchema,
  exchangeRate: z.string().nullable(),
  remainingPen: z.string(),
  installmentNumber: z.number().int().positive(),
  totalInstallments: z.number().int().positive(),
  documentId: z.string().uuid(),
  documentHref: z.string(),
  voucherType: VoucherTypeSchema,
  voucherNumber: z.string(),
  issueDate: IsoDateSchema,
  documentTotal: z.string(),
  counterpartyId: z.string().uuid().nullable(),
  counterpartyName: z.string(),
  counterpartyDocument: z.string().nullable(),
  allocations: z.array(ObligationPaymentSummarySchema),
});

export const ObligationSortBySchema = z.enum([
  'dueDate',
  'counterpartyName',
  'remainingAmount',
  'expectedAmount',
  'status',
]);

export const ListObligationsQuerySchema = CursorPageQuerySchema.extend({
  kind: ObligationKindSchema,
  status: ObligationStatusSchema.optional(),
  openOnly: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional(),
  overdueOnly: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional(),
  counterpartyId: z.string().uuid().optional(),
  q: z.string().trim().max(120).optional(),
  sortBy: ObligationSortBySchema.optional(),
  sortDir: SortDirSchema.optional(),
});

export const ListObligationsSummarySchema = z.object({
  pendingTotalPen: z.string(),
  pendingCount: z.number().int().nonnegative(),
  overdueTotalPen: z.string(),
  overdueCount: z.number().int().nonnegative(),
});

export const ListObligationsResponseSchema = z.object({
  asOf: z.string(),
  businessDate: IsoDateSchema,
  summary: ListObligationsSummarySchema,
  items: z.array(ObligationListItemSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export const ObligationPaymentPartSchema = z
  .object({
    method: PaymentMethodSchema,
    amount: PositiveMoneyStringSchema,
    referenceNumber: OptionalTrimmedText,
    accountId: z.string().uuid().optional(),
    note: OptionalTrimmedText,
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

export const PayObligationBodySchema = z.object({
  parts: z
    .array(ObligationPaymentPartSchema)
    .min(1, 'Agrega al menos un medio de pago.')
    .max(10, 'Puedes dividir el cobro en como máximo 10 partes.'),
  paymentDate: IsoDateSchema.optional(),
  cashTendered: PositiveMoneyStringSchema.optional(),
  note: OptionalTrimmedText,
});

export const PayObligationResponseSchema = z.object({
  obligation: ObligationListItemSchema,
  payments: z.array(PaymentSchema),
  allocations: z.array(PaymentAllocationSchema),
  ledgerEntries: z.array(LedgerEntrySchema),
  receipt: PaymentReceiptSchema,
});

export const BatchAllocationModeSchema = z.enum(['fifo', 'manual']);

export const BatchObligationAllocationInputSchema = z.object({
  obligationId: z.string().uuid('Selecciona una cuota válida.'),
  amount: PositiveMoneyStringSchema,
});

export const BatchPayObligationsBodySchema = z
  .object({
    kind: ObligationKindSchema,
    counterpartyId: z.string().uuid('Selecciona un cliente o proveedor válido.'),
    currency: CurrencySchema,
    allocationMode: BatchAllocationModeSchema.default('fifo'),
    obligationIds: z.array(z.string().uuid()).min(1).max(100).optional(),
    allocations: z.array(BatchObligationAllocationInputSchema).min(1).max(100).optional(),
    parts: z
      .array(ObligationPaymentPartSchema)
      .min(1, 'Agrega al menos un medio de pago.')
      .max(5, 'Puedes dividir el pago en como máximo 5 medios.'),
    paymentDate: IsoDateSchema.optional(),
    cashTendered: PositiveMoneyStringSchema.optional(),
    exchangeRate: z.string().trim().optional(),
    note: OptionalTrimmedText,
  })
  .superRefine((data, ctx) => {
    if (data.allocationMode === 'manual') {
      if (!data.allocations || data.allocations.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['allocations'],
          message: 'Indica el monto a abonar en al menos un comprobante o cuota.',
        });
        return;
      }
      const seen = new Set<string>();
      for (let i = 0; i < data.allocations.length; i += 1) {
        const item = data.allocations[i];
        if (!item) continue;
        if (seen.has(item.obligationId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['allocations', i, 'obligationId'],
            message: 'No repitas la misma cuota en la distribución manual.',
          });
        }
        seen.add(item.obligationId);
      }
    } else if (data.obligationIds) {
      const seen = new Set<string>();
      for (let i = 0; i < data.obligationIds.length; i += 1) {
        const id = data.obligationIds[i];
        if (!id) continue;
        if (seen.has(id)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['obligationIds', i],
            message: 'No repitas la misma cuota en la selección.',
          });
        }
        seen.add(id);
      }
    }
  });

export const BatchPayObligationsResponseSchema = z.object({
  payments: z.array(PaymentSchema),
  allocations: z.array(PaymentAllocationSchema),
  obligations: z.array(PaymentObligationSchema),
  ledgerEntries: z.array(LedgerEntrySchema),
  receipt: PaymentReceiptSchema,
});

export type InstallmentInput = z.infer<typeof InstallmentInputSchema>;
export type ObligationPaymentSummary = z.infer<typeof ObligationPaymentSummarySchema>;
export type ObligationListItem = z.infer<typeof ObligationListItemSchema>;
export type ObligationSortBy = z.infer<typeof ObligationSortBySchema>;
export type ListObligationsQuery = z.infer<typeof ListObligationsQuerySchema>;
export type ListObligationsSummary = z.infer<typeof ListObligationsSummarySchema>;
export type ListObligationsResponse = z.infer<typeof ListObligationsResponseSchema>;
export type ObligationPaymentPart = z.infer<typeof ObligationPaymentPartSchema>;
export type PayObligationBody = z.infer<typeof PayObligationBodySchema>;
export type PayObligationResponse = z.infer<typeof PayObligationResponseSchema>;
export type BatchAllocationMode = z.infer<typeof BatchAllocationModeSchema>;
export type BatchObligationAllocationInput = z.infer<typeof BatchObligationAllocationInputSchema>;
export type BatchPayObligationsBody = z.infer<typeof BatchPayObligationsBodySchema>;
export type BatchPayObligationsResponse = z.infer<typeof BatchPayObligationsResponseSchema>;
