import { assertInstallmentsSumEqualsTotal, Money } from '@gestion-comercial/domain';
import { z } from 'zod';
import { CurrencySchema, LedgerEntrySchema, PositiveMoneyStringSchema } from './accounts.js';
import { CursorPageQuerySchema } from './common.js';
import { IsoDateSchema, VoucherTypeSchema } from './config.js';
import {
  InlineCollectCustomerSchema,
  ObligationKindSchema,
  ObligationStatusSchema,
  PaymentAllocationSchema,
  PaymentMethodSchema,
  PaymentObligationSchema,
  PaymentSchema,
  PaymentStatusSchema,
} from './payments.js';
import { ExchangeRateStringSchema, SaleSchema } from './sales.js';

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

export const CreateCreditSaleBodySchema = z
  .object({
    amount: PositiveMoneyStringSchema,
    currency: CurrencySchema.default('PEN'),
    exchangeRate: ExchangeRateStringSchema.optional().nullable(),
    includesIgv: z.boolean().default(true),
    counterpartyId: z.string().uuid().nullable().optional(),
    customer: InlineCollectCustomerSchema.nullable().optional(),
    voucherType: z.enum(['01', '03']).optional(),
    note: OptionalTrimmedText,
    installments: z
      .array(InstallmentInputSchema)
      .min(1, 'Agrega al menos una cuota para vender al Fiado.')
      .max(60, 'Puedes programar como máximo 60 cuotas.'),
  })
  .superRefine((data, ctx) => {
    if (!data.counterpartyId && !data.customer) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['counterpartyId'],
        message: 'Para vender al Fiado debes seleccionar o registrar un cliente identificado.',
      });
    }
    if (data.counterpartyId && data.customer) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['counterpartyId'],
        message: 'Elige un cliente existente o registra uno nuevo, no ambos a la vez.',
      });
    }
    if (data.currency === 'USD' && !data.exchangeRate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exchangeRate'],
        message: 'Ingresa el tipo de cambio para ventas en dólares.',
      });
    }
    try {
      const normalized = Money.fromString(data.amount).toFixed();
      assertInstallmentsSumEqualsTotal(normalized, data.installments);
    } catch (error) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['installments'],
        message:
          error instanceof Error
            ? error.message
            : 'La suma de las cuotas debe coincidir con el total de la venta.',
      });
    }
  });

export const CreateCreditSaleResponseSchema = z.object({
  sale: SaleSchema,
  obligations: z.array(PaymentObligationSchema),
});

export const ObligationPaymentSummarySchema = z.object({
  id: z.string().uuid(),
  paymentId: z.string().uuid(),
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

export const ListObligationsQuerySchema = CursorPageQuerySchema.extend({
  kind: ObligationKindSchema,
  status: ObligationStatusSchema.optional(),
  overdueOnly: z
    .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
    .optional(),
  counterpartyId: z.string().uuid().optional(),
  q: z.string().trim().max(120).optional(),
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
  note: OptionalTrimmedText,
});

export const PayObligationResponseSchema = z.object({
  obligation: ObligationListItemSchema,
  payments: z.array(PaymentSchema),
  allocations: z.array(PaymentAllocationSchema),
  ledgerEntries: z.array(LedgerEntrySchema),
});

export type InstallmentInput = z.infer<typeof InstallmentInputSchema>;
export type CreateCreditSaleBody = z.infer<typeof CreateCreditSaleBodySchema>;
export type CreateCreditSaleResponse = z.infer<typeof CreateCreditSaleResponseSchema>;
export type ObligationPaymentSummary = z.infer<typeof ObligationPaymentSummarySchema>;
export type ObligationListItem = z.infer<typeof ObligationListItemSchema>;
export type ListObligationsQuery = z.infer<typeof ListObligationsQuerySchema>;
export type ListObligationsSummary = z.infer<typeof ListObligationsSummarySchema>;
export type ListObligationsResponse = z.infer<typeof ListObligationsResponseSchema>;
export type ObligationPaymentPart = z.infer<typeof ObligationPaymentPartSchema>;
export type PayObligationBody = z.infer<typeof PayObligationBodySchema>;
export type PayObligationResponse = z.infer<typeof PayObligationResponseSchema>;
