import { z } from 'zod';
import { AccountKindSchema, CurrencySchema, LedgerDirectionSchema } from './accounts.js';
import { CursorPageQuerySchema, MoneyStringSchema } from './common.js';
import { IsoDateSchema } from './config.js';

export const DashboardCashStatusSchema = z.enum(['no_cash_box', 'open', 'closed']);

export const DashboardCashCardSchema = z.object({
  hasCashBox: z.boolean(),
  status: DashboardCashStatusSchema,
  accountId: z.string().uuid().nullable(),
  accountName: z.string().nullable(),
  sessionId: z.string().uuid().nullable(),
  openedAt: z.string().nullable(),
  amountPen: MoneyStringSchema.nullable(),
  amountUsd: MoneyStringSchema.nullable(),
});

export const DashboardBankItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  kind: AccountKindSchema,
  currency: CurrencySchema,
  balance: MoneyStringSchema,
});

export const DashboardBanksCardSchema = z.object({
  hasAccounts: z.boolean(),
  totalPen: MoneyStringSchema.nullable(),
  totalUsd: MoneyStringSchema.nullable(),
  accounts: z.array(DashboardBankItemSchema),
});

export const DashboardReceivablesCardSchema = z.object({
  hasRecords: z.boolean(),
  totalPen: MoneyStringSchema.nullable(),
  pendingCount: z.number().int().nonnegative(),
  overdueCount: z.number().int().nonnegative(),
});

export const DashboardPayablesCardSchema = z.object({
  hasRecords: z.boolean(),
  totalPen: MoneyStringSchema.nullable(),
  pendingCount: z.number().int().nonnegative(),
  overdueCount: z.number().int().nonnegative(),
  dueTomorrowCount: z.number().int().nonnegative(),
});

export const DashboardSalesTodayCardSchema = z.object({
  hasRecords: z.boolean(),
  totalPen: MoneyStringSchema.nullable(),
  count: z.number().int().nonnegative(),
});

export const DashboardTodayResponseSchema = z.object({
  asOf: z.string(),
  businessDate: IsoDateSchema,
  cash: DashboardCashCardSchema,
  banks: DashboardBanksCardSchema,
  receivables: DashboardReceivablesCardSchema,
  payables: DashboardPayablesCardSchema,
  salesToday: DashboardSalesTodayCardSchema,
});

export const DashboardMovementActionSchema = z.enum(['collected', 'paid_out', 'adjusted', 'moved']);

export const DashboardMovementItemSchema = z.object({
  id: z.string().uuid(),
  occurredAt: z.string(),
  businessDate: IsoDateSchema,
  actorName: z.string(),
  direction: LedgerDirectionSchema,
  action: DashboardMovementActionSchema,
  amount: MoneyStringSchema,
  currency: CurrencySchema,
  accountName: z.string(),
  methodLabel: z.string(),
  summary: z.string(),
  href: z.string(),
});

export const ListDashboardMovementsQuerySchema = CursorPageQuerySchema.extend({
  businessDate: IsoDateSchema.optional(),
});

export const ListDashboardMovementsResponseSchema = z.object({
  asOf: z.string(),
  items: z.array(DashboardMovementItemSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
});

export type DashboardCashStatus = z.infer<typeof DashboardCashStatusSchema>;
export type DashboardCashCard = z.infer<typeof DashboardCashCardSchema>;
export type DashboardBankItem = z.infer<typeof DashboardBankItemSchema>;
export type DashboardBanksCard = z.infer<typeof DashboardBanksCardSchema>;
export type DashboardReceivablesCard = z.infer<typeof DashboardReceivablesCardSchema>;
export type DashboardPayablesCard = z.infer<typeof DashboardPayablesCardSchema>;
export type DashboardSalesTodayCard = z.infer<typeof DashboardSalesTodayCardSchema>;
export type DashboardTodayResponse = z.infer<typeof DashboardTodayResponseSchema>;
export type DashboardMovementAction = z.infer<typeof DashboardMovementActionSchema>;
export type DashboardMovementItem = z.infer<typeof DashboardMovementItemSchema>;
export type ListDashboardMovementsQuery = z.infer<typeof ListDashboardMovementsQuerySchema>;
export type ListDashboardMovementsResponse = z.infer<typeof ListDashboardMovementsResponseSchema>;
