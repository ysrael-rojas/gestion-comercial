import { PAYMENT_DIRECTIONS, PAYMENT_METHODS } from '@gestion-comercial/domain';
import { z } from 'zod';
import { CurrencySchema } from './accounts.js';
import { CursorPageQuerySchema, MoneyStringSchema } from './common.js';
import { IsoDateSchema, VoucherTypeSchema } from './config.js';

export const PaymentReceiptStatusSchema = z.enum(['issued', 'voided']);

export const PaymentReceiptPartSnapshotSchema = z.object({
  paymentId: z.string().uuid(),
  method: z.enum(PAYMENT_METHODS),
  methodLabel: z.string(),
  accountName: z.string(),
  amount: MoneyStringSchema,
  referenceNumber: z.string().nullable(),
});

export const PaymentReceiptAllocationSnapshotSchema = z.object({
  obligationId: z.string().uuid(),
  voucherType: VoucherTypeSchema.nullable().optional(),
  voucherNumber: z.string().nullable().optional(),
  installmentNumber: z.number().int().positive(),
  totalInstallments: z.number().int().positive(),
  dueDate: IsoDateSchema,
  allocatedAmount: MoneyStringSchema,
  remainingAfter: MoneyStringSchema,
});

export const PaymentReceiptSnapshotSchema = z.object({
  organizationName: z.string(),
  organizationRuc: z.string(),
  organizationAddress: z.string().nullable(),
  voucherType: VoucherTypeSchema.nullable(),
  voucherNumber: z.string().nullable(),
  counterpartyName: z.string().nullable(),
  counterpartyDocument: z.string().nullable(),
  recordedByName: z.string(),
  cashTendered: MoneyStringSchema.nullable(),
  cashChange: MoneyStringSchema.nullable(),
  remainingBalanceAfter: MoneyStringSchema,
  note: z.string().nullable(),
  parts: z.array(PaymentReceiptPartSnapshotSchema),
  allocations: z.array(PaymentReceiptAllocationSnapshotSchema),
});

export const PaymentReceiptSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  receiptNumber: z.string(),
  sequenceNumber: z.number().int().positive(),
  direction: z.enum(PAYMENT_DIRECTIONS),
  saleId: z.string().uuid().nullable(),
  purchaseId: z.string().uuid().nullable(),
  counterpartyId: z.string().uuid().nullable().optional(),
  paymentDate: IsoDateSchema,
  currency: CurrencySchema,
  totalAmount: MoneyStringSchema,
  status: PaymentReceiptStatusSchema,
  voidedAt: z.string().nullable(),
  voidedReason: z.string().nullable(),
  snapshot: PaymentReceiptSnapshotSchema,
  createdAt: z.string(),
  createdBy: z.string().uuid(),
});

export const ListPaymentReceiptsQuerySchema = CursorPageQuerySchema.extend({
  saleId: z.string().uuid().optional(),
  purchaseId: z.string().uuid().optional(),
  direction: z.enum(PAYMENT_DIRECTIONS).optional(),
  status: PaymentReceiptStatusSchema.optional(),
});

export const ListPaymentReceiptsResponseSchema = z.object({
  items: z.array(PaymentReceiptSchema),
  nextCursor: z.string().nullable(),
});

export type PaymentReceiptStatus = z.infer<typeof PaymentReceiptStatusSchema>;
export type PaymentReceiptPartSnapshot = z.infer<typeof PaymentReceiptPartSnapshotSchema>;
export type PaymentReceiptAllocationSnapshot = z.infer<
  typeof PaymentReceiptAllocationSnapshotSchema
>;
export type PaymentReceiptSnapshot = z.infer<typeof PaymentReceiptSnapshotSchema>;
export type PaymentReceipt = z.infer<typeof PaymentReceiptSchema>;
export type ListPaymentReceiptsQuery = z.infer<typeof ListPaymentReceiptsQuerySchema>;
export type ListPaymentReceiptsResponse = z.infer<typeof ListPaymentReceiptsResponseSchema>;
