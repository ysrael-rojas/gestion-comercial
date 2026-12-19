import {
  assertInstallmentsSumEqualsTotal,
  COUNTERPARTY_DOCUMENT_TYPES,
  DOCUMENT_ORIGINS,
  isValidSeriesCodeForType,
  MAX_CORRELATIVO,
  Money,
  normalizeSeriesCode,
  PAYMENT_CONDITIONS,
  parseExchangeRate,
  SUNAT_STATUSES,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { CurrencySchema } from './accounts.js';
import {
  type DocumentStatus,
  DocumentStatusSchema,
  MoneyStringSchema,
  SortDirSchema,
} from './common.js';
import { IsoDateSchema, VoucherSeriesSchema, VoucherTypeSchema } from './config.js';
import { InstallmentInputSchema } from './obligations.js';
import { PaymentObligationSchema } from './payments.js';

export { type DocumentStatus, DocumentStatusSchema };
export const DocumentOriginSchema = z.enum(DOCUMENT_ORIGINS);
export const SunatStatusSchema = z.enum(SUNAT_STATUSES);
export const PaymentConditionSchema = z.enum(PAYMENT_CONDITIONS);
export const SalePaymentStatusSchema = z.enum(['paid', 'partial', 'pending', 'overdue', 'voided']);

export const ExchangeRateStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,4})?$/, 'Ingresa un tipo de cambio válido (ej. 3.7500).')
  .refine((val) => {
    try {
      parseExchangeRate(val);
      return true;
    } catch {
      return false;
    }
  }, 'El tipo de cambio debe ser mayor a cero.');

const OptionalTrimmedNotesSchema = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const SaleCounterpartySummarySchema = z.object({
  id: z.string().uuid(),
  documentType: z.enum(COUNTERPARTY_DOCUMENT_TYPES),
  documentNumber: z.string(),
  legalName: z.string(),
  tradeName: z.string().nullable(),
});

export const SaleNumberWarningCodeSchema = z.enum(['gap', 'closed_series', 'out_of_range']);

export const SaleNumberWarningSchema = z.object({
  code: SaleNumberWarningCodeSchema,
  message: z.string(),
  missingCorrelativos: z.array(z.number().int()).optional(),
  missingVoucherIds: z.array(z.string()).optional(),
});

export const SaleSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  voucherType: VoucherTypeSchema,
  series: z.string().nullable(),
  correlativo: z.number().int().nullable(),
  voucherNumber: z.string().nullable(),
  issueDate: IsoDateSchema,
  counterpartyId: z.string().uuid().nullable(),
  counterparty: SaleCounterpartySummarySchema.nullable(),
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
  paymentStatus: SalePaymentStatusSchema,
  paidAmount: z.string(),
  remainingAmount: z.string(),
  status: DocumentStatusSchema,
  notes: z.string().nullable(),
  origin: DocumentOriginSchema,
  sunatStatus: SunatStatusSchema,
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  createdByName: z.string(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().uuid().nullable(),
});

export const SaleDetailSchema = SaleSchema.extend({
  obligations: z.array(PaymentObligationSchema),
});

export const CreateSaleResponseSchema = SaleDetailSchema.extend({
  warnings: z.array(SaleNumberWarningSchema),
});

export const SaleSortBySchema = z.enum([
  'issueDate',
  'voucherNumber',
  'counterparty',
  'total',
  'status',
]);

export const ListSalesQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  status: DocumentStatusSchema.optional(),
  paymentCondition: PaymentConditionSchema.optional(),
  paymentStatus: SalePaymentStatusSchema.optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  sortBy: SaleSortBySchema.optional(),
  sortDir: SortDirSchema.optional(),
});

export const ListSalesResponseSchema = z.object({
  items: z.array(SaleSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export const CreateSaleBodySchema = z
  .object({
    origin: DocumentOriginSchema.default('this_system'),
    voucherType: VoucherTypeSchema,
    voucherSeriesId: z.string().uuid().optional(),
    series: z
      .string()
      .trim()
      .transform((value) => normalizeSeriesCode(value))
      .refine(
        (value) => /^[A-Z0-9]{4}$/.test(value),
        'La serie debe tener 4 caracteres (ej. F001 o B001).',
      )
      .optional(),
    correlativo: z.coerce
      .number()
      .int('El número debe ser un entero.')
      .min(1, 'El número debe ser al menos 1.')
      .max(MAX_CORRELATIVO, `El número no puede superar ${MAX_CORRELATIVO}.`)
      .optional(),
    issueDate: IsoDateSchema.optional(),
    counterpartyId: z.string().uuid('Selecciona un cliente.'),
    currency: CurrencySchema.default('PEN'),
    exchangeRate: ExchangeRateStringSchema.optional().nullable(),
    amount: MoneyStringSchema,
    includesIgv: z.boolean().default(true),
    paymentCondition: PaymentConditionSchema.default('cash'),
    creditDueDate: IsoDateSchema.optional().nullable(),
    installmentCount: z.coerce.number().int().min(1).max(60).optional(),
    installments: z
      .array(InstallmentInputSchema)
      .min(1, 'Agrega al menos una cuota.')
      .max(60, 'Puedes programar como máximo 60 cuotas.')
      .optional(),
    sunatStatus: SunatStatusSchema.optional(),
    notes: OptionalTrimmedNotesSchema,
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
        message: 'Ingresa el tipo de cambio para ventas en dólares.',
      });
    }

    if (data.series !== undefined && !isValidSeriesCodeForType(data.voucherType, data.series)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['series'],
        message: 'La serie ingresada no corresponde al tipo de comprobante elegido.',
      });
    }

    if (data.origin === 'external') {
      if (!data.series) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['series'],
          message: 'Ingresa la serie del comprobante histórico.',
        });
      }
      if (data.correlativo === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['correlativo'],
          message: 'Ingresa el número del comprobante histórico.',
        });
      }
      if (!data.issueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['issueDate'],
          message: 'Ingresa la fecha de emisión del comprobante histórico.',
        });
      }
    }

    if (data.paymentCondition === 'cash') {
      if (data.creditDueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['creditDueDate'],
          message: 'Las ventas al contado no usan fecha límite de crédito.',
        });
      }
      if (data.installmentCount !== undefined && data.installmentCount !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['installmentCount'],
          message: 'Las ventas al contado no se dividen en cuotas.',
        });
      }
      if (data.installments && data.installments.length > 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['installments'],
          message: 'Las ventas al contado no se dividen en cuotas.',
        });
      }
    } else {
      if (!data.creditDueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['creditDueDate'],
          message: 'Ingresa la fecha límite de pago para ventas al crédito.',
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

export const CheckSaleNumberQuerySchema = z
  .object({
    voucherType: VoucherTypeSchema,
    series: z
      .string()
      .trim()
      .transform((value) => normalizeSeriesCode(value))
      .refine(
        (value) => /^[A-Z0-9]{4}$/.test(value),
        'La serie debe tener 4 caracteres (ej. F001 o B001).',
      ),
    correlativo: z.coerce
      .number()
      .int('El número debe ser un entero.')
      .min(1, 'El número debe ser al menos 1.')
      .max(MAX_CORRELATIVO, `El número no puede superar ${MAX_CORRELATIVO}.`),
  })
  .superRefine((data, ctx) => {
    if (!isValidSeriesCodeForType(data.voucherType, data.series)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['series'],
        message: 'La serie ingresada no corresponde al tipo de comprobante elegido.',
      });
    }
  });

export const CheckSaleNumberResponseSchema = z.object({
  voucherNumber: z.string(),
  isDuplicate: z.boolean(),
  duplicateSale: z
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
  warnings: z.array(SaleNumberWarningSchema),
  seriesInfo: z
    .object({
      id: z.string().uuid(),
      numberingMode: z.enum(['auto', 'manual']),
      startingCorrelativo: z.number().int(),
      lastUsedCorrelativo: z.number().int(),
      validFrom: IsoDateSchema,
      validTo: IsoDateSchema.nullable(),
      isActive: z.boolean(),
    })
    .nullable(),
});

export const VoidGapSaleBodySchema = z
  .object({
    voucherType: VoucherTypeSchema,
    series: z
      .string()
      .trim()
      .transform((value) => normalizeSeriesCode(value))
      .refine(
        (value) => /^[A-Z0-9]{4}$/.test(value),
        'La serie debe tener 4 caracteres (ej. F001 o B001).',
      ),
    correlativo: z.coerce
      .number()
      .int('El número debe ser un entero.')
      .min(1, 'El número debe ser al menos 1.')
      .max(MAX_CORRELATIVO, `El número no puede superar ${MAX_CORRELATIVO}.`),
    issueDate: IsoDateSchema.optional(),
    notes: OptionalTrimmedNotesSchema,
  })
  .superRefine((data, ctx) => {
    if (!isValidSeriesCodeForType(data.voucherType, data.series)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['series'],
        message: 'La serie ingresada no corresponde al tipo de comprobante elegido.',
      });
    }
  });

export const VoidSaleBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const SaleFormContextResponseSchema = z.object({
  today: IsoDateSchema,
  defaultVoucherType: VoucherTypeSchema,
  activeIgvRate: z.string(),
  unidentifiedBoletaThreshold: z.string().nullable(),
  canLoadHistorical: z.boolean(),
  canVoid: z.boolean(),
  series: z.array(VoucherSeriesSchema),
});

export type DocumentOrigin = z.infer<typeof DocumentOriginSchema>;
export type SunatStatus = z.infer<typeof SunatStatusSchema>;
export type PaymentCondition = z.infer<typeof PaymentConditionSchema>;
export type SalePaymentStatus = z.infer<typeof SalePaymentStatusSchema>;
export type SaleCounterpartySummary = z.infer<typeof SaleCounterpartySummarySchema>;
export type SaleNumberWarningCode = z.infer<typeof SaleNumberWarningCodeSchema>;
export type SaleNumberWarning = z.infer<typeof SaleNumberWarningSchema>;
export type Sale = z.infer<typeof SaleSchema>;
export type SaleDetail = z.infer<typeof SaleDetailSchema>;
export type CreateSaleResponse = z.infer<typeof CreateSaleResponseSchema>;
export type SaleSortBy = z.infer<typeof SaleSortBySchema>;
export type ListSalesQuery = z.infer<typeof ListSalesQuerySchema>;
export type ListSalesResponse = z.infer<typeof ListSalesResponseSchema>;
export type CreateSaleBody = z.infer<typeof CreateSaleBodySchema>;
export type CheckSaleNumberQuery = z.infer<typeof CheckSaleNumberQuerySchema>;
export type CheckSaleNumberResponse = z.infer<typeof CheckSaleNumberResponseSchema>;
export type VoidGapSaleBody = z.infer<typeof VoidGapSaleBodySchema>;
export type VoidSaleBody = z.infer<typeof VoidSaleBodySchema>;
export type SaleFormContextResponse = z.infer<typeof SaleFormContextResponseSchema>;
