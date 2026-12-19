import { z } from 'zod';
import {
  CurrencySchema,
  LedgerDirectionSchema,
  LedgerEntrySchema,
  NonNegativeMoneyStringSchema,
} from './accounts.js';
import { SortDirSchema } from './common.js';

export const CashSessionStatusSchema = z.enum(['open', 'closed']);
export const CashDifferenceStatusSchema = z.enum(['match', 'shortage', 'surplus']);

const DenominationCountSchema = z.coerce
  .number()
  .int('Ingresa cantidades enteras.')
  .min(0, 'No puedes ingresar cantidades negativas.')
  .max(1_000_000, 'Cantidad demasiado alta.');

export const DenominationCountsSchema = z
  .object({
    billetes: z
      .object({
        '200': DenominationCountSchema.default(0),
        '100': DenominationCountSchema.default(0),
        '50': DenominationCountSchema.default(0),
        '20': DenominationCountSchema.default(0),
        '10': DenominationCountSchema.default(0),
      })
      .strict(),
    monedas: z
      .object({
        '5': DenominationCountSchema.default(0),
        '2': DenominationCountSchema.default(0),
        '1': DenominationCountSchema.default(0),
        '0.50': DenominationCountSchema.default(0),
        '0.20': DenominationCountSchema.default(0),
        '0.10': DenominationCountSchema.default(0),
      })
      .strict(),
  })
  .strict();

export const CashAdjustmentSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  cashSessionId: z.string().uuid(),
  direction: LedgerDirectionSchema,
  amount: z.string(),
  reason: z.string(),
  approvedBy: z.string().uuid(),
  approvedByName: z.string(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  createdByName: z.string(),
});

export const CashSessionBreakdownSchema = z.object({
  openingAmount: z.string(),
  cashSalesIn: z.string(),
  otherIn: z.string(),
  totalIn: z.string(),
  totalOut: z.string(),
  expectedAmount: z.string(),
});

export const CashSessionSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  accountId: z.string().uuid(),
  accountName: z.string(),
  currency: CurrencySchema,
  status: CashSessionStatusSchema,
  openedAt: z.string(),
  openedBy: z.string().uuid(),
  openedByName: z.string(),
  openingAmount: z.string(),
  closedAt: z.string().nullable(),
  closedBy: z.string().uuid().nullable(),
  closedByName: z.string().nullable(),
  expectedAmount: z.string().nullable(),
  countedAmount: z.string().nullable(),
  differenceAmount: z.string().nullable(),
  denominationCounts: DenominationCountsSchema.nullable(),
  closingNote: z.string().nullable(),
  adjustment: CashAdjustmentSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string().nullable(),
});

export const CashBoxSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  currency: CurrencySchema,
  balance: z.string(),
  isActive: z.boolean(),
});

export const CurrentCashSessionQuerySchema = z.object({
  accountId: z.string().uuid('Selecciona una caja válida.').optional(),
});

export const CurrentCashSessionResponseSchema = z.object({
  session: CashSessionSchema.nullable(),
  breakdown: CashSessionBreakdownSchema.nullable(),
  cashBoxes: z.array(CashBoxSummarySchema),
  canApproveAdjustment: z.boolean(),
  asOf: z.string(),
});

export const OpenCashSessionBodySchema = z.object({
  accountId: z.string().uuid('Selecciona una caja válida.'),
  openingAmount: NonNegativeMoneyStringSchema.default('0.00'),
});

export const CloseCashSessionBodySchema = z
  .object({
    denominationCounts: DenominationCountsSchema,
    registerAdjustment: z.boolean().default(false),
    adjustmentReason: z.union([z.string().trim().max(500), z.null()]).optional(),
    closingNote: z.union([z.string().trim().max(500), z.null()]).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.registerAdjustment &&
      (!data.adjustmentReason || data.adjustmentReason.trim().length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['adjustmentReason'],
        message: 'Indica el motivo del ajuste (mínimo 3 caracteres).',
      });
    }
  });

export const CloseCashSessionResponseSchema = z.object({
  session: CashSessionSchema,
  breakdown: CashSessionBreakdownSchema,
  adjustmentLedgerEntry: LedgerEntrySchema.nullable(),
  closingLedgerEntry: LedgerEntrySchema.nullable(),
});

export const CashSessionSortBySchema = z.enum(['openedAt', 'closedAt', 'difference', 'status']);

export const ListCashSessionsQuerySchema = z.object({
  accountId: z.string().uuid().optional(),
  status: CashSessionStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  page: z.coerce.number().int().min(1).optional(),
  sortBy: CashSessionSortBySchema.optional(),
  sortDir: SortDirSchema.optional(),
});

export const ListCashSessionsResponseSchema = z.object({
  items: z.array(CashSessionSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export type CashSessionStatus = z.infer<typeof CashSessionStatusSchema>;
export type CashDifferenceStatus = z.infer<typeof CashDifferenceStatusSchema>;
export type DenominationCountsInput = z.infer<typeof DenominationCountsSchema>;
export type CashAdjustment = z.infer<typeof CashAdjustmentSchema>;
export type CashSessionBreakdown = z.infer<typeof CashSessionBreakdownSchema>;
export type CashSession = z.infer<typeof CashSessionSchema>;
export type CashBoxSummary = z.infer<typeof CashBoxSummarySchema>;
export type CurrentCashSessionQuery = z.infer<typeof CurrentCashSessionQuerySchema>;
export type CurrentCashSessionResponse = z.infer<typeof CurrentCashSessionResponseSchema>;
export type OpenCashSessionBody = z.infer<typeof OpenCashSessionBodySchema>;
export type CloseCashSessionBody = z.infer<typeof CloseCashSessionBodySchema>;
export type CloseCashSessionResponse = z.infer<typeof CloseCashSessionResponseSchema>;
export type ListCashSessionsQuery = z.infer<typeof ListCashSessionsQuerySchema>;
export type ListCashSessionsResponse = z.infer<typeof ListCashSessionsResponseSchema>;
