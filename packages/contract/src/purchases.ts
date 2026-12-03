import {
  DOCUMENT_ORIGINS,
  DOCUMENT_STATUSES,
  MAX_CORRELATIVO,
  Money,
  normalizeSeriesCode,
  SUNAT_STATUSES,
} from '@gestion-comercial/domain';
import { z } from 'zod';
import { CurrencySchema, LedgerEntrySchema, PositiveMoneyStringSchema } from './accounts.js';
import { MoneyStringSchema } from './common.js';
import { IsoDateSchema, VoucherTypeSchema } from './config.js';
import { InstallmentInputSchema } from './obligations.js';
import {
  PaymentAllocationSchema,
  PaymentMethodSchema,
  PaymentObligationSchema,
  PaymentSchema,
} from './payments.js';
import {
  DocumentOriginSchema,
  DocumentStatusSchema,
  ExchangeRateStringSchema,
  SaleCounterpartySummarySchema,
  SunatStatusSchema,
} from './sales.js';

export const PurchasePaymentStatusSchema = z.enum(['paid', 'partial', 'pending', 'voided']);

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

export const PurchaseImmediatePaymentInputSchema = z
  .object({
    method: PaymentMethodSchema,
    amount: PositiveMoneyStringSchema.optional(),
    referenceNumber: OptionalTrimmedText,
    accountId: z.string().uuid().optional(),
    paymentDate: IsoDateSchema.optional(),
    note: OptionalTrimmedText,
  })
  .superRefine((data, ctx) => {
    if (data.method === '013') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['method'],
        message: 'El pago en cuotas a proveedores estará disponible en una próxima actualización.',
      });
    }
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
    sunatStatus: SunatStatusSchema.optional(),
    notes: OptionalTrimmedNotesSchema,
    payment: PurchaseImmediatePaymentInputSchema.nullable().optional(),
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

    if (data.payment && data.installments) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['installments'],
        message: 'No puedes registrar un pago inmediato y cuotas a la vez.',
      });
    }
  });

export const CreatePurchaseResponseSchema = z.object({
  purchase: PurchaseSchema,
  obligation: PaymentObligationSchema,
  payment: PaymentSchema.nullable(),
  allocation: PaymentAllocationSchema.nullable(),
  ledgerEntry: LedgerEntrySchema.nullable(),
  warnings: z.array(PurchaseNumberWarningSchema),
});

export const PayPurchaseBodySchema = z
  .object({
    method: PaymentMethodSchema,
    amount: PositiveMoneyStringSchema.optional(),
    referenceNumber: OptionalTrimmedText,
    accountId: z.string().uuid().optional(),
    paymentDate: IsoDateSchema.optional(),
    note: OptionalTrimmedText,
  })
  .superRefine((data, ctx) => {
    if (data.method === '013') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['method'],
        message: 'El pago en cuotas a proveedores estará disponible en una próxima actualización.',
      });
    }
  });

export const PayPurchaseResponseSchema = z.object({
  purchase: PurchaseSchema,
  payment: PaymentSchema,
  obligation: PaymentObligationSchema,
  allocation: PaymentAllocationSchema,
  ledgerEntry: LedgerEntrySchema,
});

export const VoidPurchaseBodySchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export const VoidPurchaseResponseSchema = z.object({
  purchase: PurchaseDetailSchema,
  reversedPaymentCount: z.number().int(),
});

export const ListPurchasesQuerySchema = z.object({
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  supplierId: z.string().uuid().optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
});

export const ListPurchasesResponseSchema = z.object({
  items: z.array(PurchaseSchema),
  nextCursor: z.string().nullable(),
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
export type PurchaseImmediatePaymentInput = z.infer<typeof PurchaseImmediatePaymentInputSchema>;
export type CreatePurchaseBody = z.infer<typeof CreatePurchaseBodySchema>;
export type CreatePurchaseResponse = z.infer<typeof CreatePurchaseResponseSchema>;
export type PayPurchaseBody = z.infer<typeof PayPurchaseBodySchema>;
export type PayPurchaseResponse = z.infer<typeof PayPurchaseResponseSchema>;
export type VoidPurchaseBody = z.infer<typeof VoidPurchaseBodySchema>;
export type VoidPurchaseResponse = z.infer<typeof VoidPurchaseResponseSchema>;
export type ListPurchasesQuery = z.infer<typeof ListPurchasesQuerySchema>;
export type ListPurchasesResponse = z.infer<typeof ListPurchasesResponseSchema>;
