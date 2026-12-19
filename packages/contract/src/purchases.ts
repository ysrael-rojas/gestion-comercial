import {
  assertInstallmentsSumEqualsTotal,
  DOCUMENT_ORIGINS,
  DOCUMENT_STATUSES,
  MAX_CORRELATIVO,
  Money,
  normalizeSeriesCode,
  SUNAT_STATUSES,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { CurrencySchema, LedgerEntrySchema, PositiveMoneyStringSchema } from './accounts.js';
import { MoneyStringSchema, SortDirSchema } from './common.js';
import { IsoDateSchema, VoucherTypeSchema } from './config.js';
import { InstallmentInputSchema } from './obligations.js';
import { PaymentReceiptSchema } from './payment-receipts.js';
import {
  PaymentAllocationSchema,
  PaymentMethodSchema,
  PaymentObligationSchema,
  PaymentPartInputSchema,
  PaymentSchema,
} from './payments.js';
import {
  DocumentOriginSchema,
  DocumentStatusSchema,
  ExchangeRateStringSchema,
  PaymentConditionSchema,
  SaleCounterpartySummarySchema,
  SunatStatusSchema,
} from './sales.js';

export const PurchasePaymentStatusSchema = z.enum([
  'paid',
  'partial',
  'pending',
  'overdue',
  'voided',
]);

export const PurchaseSeriesCodeSchema = z
  .string()
  .trim()
  .transform((value) => normalizeSeriesCode(value))
  .refine(
    (value) => /^[A-Z0-9]{4}$/.test(value),
    'La serie debe tener 4 caracteres alfanuméricos (ej. F001, E001 o B001).',
  );

const OptionalTrimmedNotesSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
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

export const PurchaseNumberWarningCodeSchema = z.enum(['gap']);

export const PurchaseNumberWarningSchema = z.object({
  code: PurchaseNumberWarningCodeSchema,
  message: z.string(),
  missingCorrelativos: z.array(z.number().int()).optional(),
  missingVoucherIds: z.array(z.string()).optional(),
});

export const PurchaseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  supplierId: z.string().uuid(),
  supplier: SaleCounterpartySummarySchema,
  voucherType: VoucherTypeSchema,
  series: z.string(),
  correlativo: z.number().int(),
  voucherNumber: z.string(),
  issueDate: IsoDateSchema,
  currency: CurrencySchema,
  exchangeRate: z.string().nullable(),
  subtotal: z.string(),
  discountAmount: z.string(),
  igvRate: z.string(),
  igvAmount: z.string(),
  otherTaxesAmount: z.string(),
  total: z.string(),
  totalPen: z.string(),
  paymentCondition: PaymentConditionSchema,
  creditDueDate: IsoDateSchema.nullable(),
  installmentCount: z.number().int(),
  isCreditFiscal: z.boolean(),
  status: DocumentStatusSchema,
  notes: z.string().nullable(),
  origin: DocumentOriginSchema,
  sunatStatus: SunatStatusSchema,
  paymentStatus: PurchasePaymentStatusSchema,
  paidAmount: z.string(),
  remainingAmount: z.string(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  createdByName: z.string(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().uuid().nullable(),
});

export const PurchaseDetailSchema = PurchaseSchema.extend({
  obligation: PaymentObligationSchema.nullable(),
  obligations: z.array(PaymentObligationSchema),
  payments: z.array(PaymentSchema),
});

export const PurchaseFormContextResponseSchema = z.object({
  today: IsoDateSchema,
  activeIgvRate: z.string(),
  canCreate: z.boolean(),
  canVoid: z.boolean(),
});

export const SupplierPurchaseSeriesItemSchema = z.object({
  series: z.string(),
  voucherType: VoucherTypeSchema,
  lastCorrelativo: z.number().int(),
  usageCount: z.number().int(),
  lastIssueDate: IsoDateSchema,
});

export const SupplierPurchaseSeriesQuerySchema = z.object({
  voucherType: VoucherTypeSchema.optional(),
});

export const SupplierPurchaseSeriesResponseSchema = z.object({
  supplierId: z.string().uuid(),
  items: z.array(SupplierPurchaseSeriesItemSchema),
});

export const CheckPurchaseNumberQuerySchema = z.object({
  supplierId: z.string().uuid('Selecciona un proveedor válido.'),
  voucherType: VoucherTypeSchema,
  series: PurchaseSeriesCodeSchema,
  correlativo: z.coerce
    .number()
    .int('El número debe ser un entero.')
    .min(1, 'El número debe ser al menos 1.')
    .max(MAX_CORRELATIVO, `El número no puede superar ${MAX_CORRELATIVO}.`),
});

export const CheckPurchaseNumberResponseSchema = z.object({
  voucherNumber: z.string(),
  isDuplicate: z.boolean(),
  duplicatePurchase: z
    .object({
      id: z.string().uuid(),
      voucherNumber: z.string(),
      issueDate: IsoDateSchema,
      status: DocumentStatusSchema,
      total: z.string(),
      currency: CurrencySchema,
    })
    .nullable(),
  blockingError: z.string().nullable(),
  warnings: z.array(PurchaseNumberWarningSchema),
});

export const CreatePurchaseBodySchema = z
  .object({
    supplierId: z.string().uuid('Selecciona un proveedor.'),
    voucherType: VoucherTypeSchema.default('01'),
    series: PurchaseSeriesCodeSchema,
    correlativo: z.coerce
      .number()
      .int('El número debe ser un entero.')
      .min(1, 'El número debe ser al menos 1.')
      .max(MAX_CORRELATIVO, `El número no puede superar ${MAX_CORRELATIVO}.`),
    issueDate: IsoDateSchema.optional(),
    currency: CurrencySchema.default('PEN'),
    exchangeRate: ExchangeRateStringSchema.optional().nullable(),
    amount: MoneyStringSchema,
    includesIgv: z.boolean().default(true),
    isCreditFiscal: z.boolean().default(false),
    paymentCondition: PaymentConditionSchema.default('cash'),
    creditDueDate: IsoDateSchema.optional().nullable(),
    installmentCount: z.coerce.number().int().min(1).max(60).optional(),
    sunatStatus: SunatStatusSchema.optional(),
    notes: OptionalTrimmedNotesSchema,
    installments: z
      .array(InstallmentInputSchema)
      .min(1, 'Agrega al menos una cuota.')
      .max(60, 'Puedes programar como máximo 60 cuotas.')
      .optional(),
  })
  .superRefine((data, ctx) => {
    try {
      const parsed = Money.fromString(data.amount);
      if (!parsed.isPositive()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['amount'],
          message: 'El total debe ser mayor a cero.',
        });
      }
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['amount'],
        message: 'Ingresa un total válido.',
      });
    }

    if (data.currency === 'USD' && !data.exchangeRate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exchangeRate'],
        message: 'Ingresa el tipo de cambio para compras en dólares.',
      });
    }

    if (data.paymentCondition === 'cash') {
      if (data.creditDueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['creditDueDate'],
          message: 'Las compras al contado no usan fecha límite de crédito.',
        });
      }
      if (data.installmentCount !== undefined && data.installmentCount !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['installmentCount'],
          message: 'Las compras al contado no se dividen en cuotas.',
        });
      }
      if (data.installments && data.installments.length > 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['installments'],
          message: 'Las compras al contado no se dividen en cuotas.',
        });
      }
    } else {
      if (!data.creditDueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['creditDueDate'],
          message: 'Ingresa la fecha límite de pago para compras al crédito.',
        });
      } else if (data.issueDate && data.creditDueDate < data.issueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['creditDueDate'],
          message: 'La fecha límite de pago no puede ser anterior a la fecha de emisión.',
        });
      }

      if (data.installments) {
        if (
          data.installmentCount !== undefined &&
          data.installments.length !== data.installmentCount
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['installments'],
            message: 'La cantidad de cuotas no coincide con el número indicado.',
          });
        }
        for (let i = 0; i < data.installments.length; i += 1) {
          const item = data.installments[i];
          if (!item) continue;
          if (data.issueDate && item.dueDate < data.issueDate) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['installments', i, 'dueDate'],
              message: 'La cuota no puede vencer antes de la fecha de emisión.',
            });
          }
          if (data.creditDueDate && item.dueDate > data.creditDueDate) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['installments', i, 'dueDate'],
              message: 'La cuota no puede vencer después de la fecha límite de pago.',
            });
          }
        }
        if (data.includesIgv) {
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
                  : 'La suma de las cuotas debe coincidir con el total.',
            });
          }
        }
      }
    }
  });

export const CreatePurchaseResponseSchema = z.object({
  purchase: PurchaseSchema,
  obligations: z.array(PaymentObligationSchema),
  warnings: z.array(PurchaseNumberWarningSchema),
});

export const PayPurchaseBodySchema = z
  .object({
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
    if ((!data.parts || data.parts.length === 0) && !data.method) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['method'],
        message: 'Elige una forma de pago o agrega al menos una parte.',
      });
    }
    if (data.method === '013') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['method'],
        message: 'Elige una forma de pago real (Efectivo, Yape, Plin, tarjeta o banco).',
      });
    }
  });

export const PayPurchaseResponseSchema = z.object({
  purchase: PurchaseSchema,
  payment: PaymentSchema,
  payments: z.array(PaymentSchema),
  obligation: PaymentObligationSchema,
  allocation: PaymentAllocationSchema,
  ledgerEntry: LedgerEntrySchema,
  receipt: PaymentReceiptSchema,
});

export const VoidPurchaseBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const VoidPurchaseResponseSchema = z.object({
  purchase: PurchaseDetailSchema,
  reversedPaymentCount: z.number().int(),
});

export const PurchaseSortBySchema = z.enum([
  'issueDate',
  'voucherNumber',
  'supplier',
  'total',
  'status',
]);

export const ListPurchasesQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  supplierId: z.string().uuid().optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  paymentCondition: PaymentConditionSchema.optional(),
  paymentStatus: PurchasePaymentStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  sortBy: PurchaseSortBySchema.optional(),
  sortDir: SortDirSchema.optional(),
});

export const ListPurchasesResponseSchema = z.object({
  items: z.array(PurchaseSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export { DOCUMENT_ORIGINS, SUNAT_STATUSES };

export type PurchasePaymentStatus = z.infer<typeof PurchasePaymentStatusSchema>;
export type PurchaseNumberWarningCode = z.infer<typeof PurchaseNumberWarningCodeSchema>;
export type PurchaseNumberWarning = z.infer<typeof PurchaseNumberWarningSchema>;
export type Purchase = z.infer<typeof PurchaseSchema>;
export type PurchaseDetail = z.infer<typeof PurchaseDetailSchema>;
export type PurchaseFormContextResponse = z.infer<typeof PurchaseFormContextResponseSchema>;
export type SupplierPurchaseSeriesItem = z.infer<typeof SupplierPurchaseSeriesItemSchema>;
export type SupplierPurchaseSeriesQuery = z.infer<typeof SupplierPurchaseSeriesQuerySchema>;
export type SupplierPurchaseSeriesResponse = z.infer<typeof SupplierPurchaseSeriesResponseSchema>;
export type CheckPurchaseNumberQuery = z.infer<typeof CheckPurchaseNumberQuerySchema>;
export type CheckPurchaseNumberResponse = z.infer<typeof CheckPurchaseNumberResponseSchema>;
export type CreatePurchaseBody = z.infer<typeof CreatePurchaseBodySchema>;
export type CreatePurchaseResponse = z.infer<typeof CreatePurchaseResponseSchema>;
export type PayPurchaseBody = z.infer<typeof PayPurchaseBodySchema>;
export type PayPurchaseResponse = z.infer<typeof PayPurchaseResponseSchema>;
export type VoidPurchaseBody = z.infer<typeof VoidPurchaseBodySchema>;
export type VoidPurchaseResponse = z.infer<typeof VoidPurchaseResponseSchema>;
export type PurchaseSortBy = z.infer<typeof PurchaseSortBySchema>;
export type ListPurchasesQuery = z.infer<typeof ListPurchasesQuerySchema>;
export type ListPurchasesResponse = z.infer<typeof ListPurchasesResponseSchema>;
