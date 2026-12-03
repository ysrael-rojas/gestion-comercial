import { sql } from 'drizzle-orm';
import {
  check,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { cashSessions } from './cash-sessions.js';
import { ledgerDirectionEnum } from './ledger-enums.js';
import { organizations } from './organizations.js';

// Append-only: sin updated_at ni updated_by.
export const cashAdjustments = pgTable(
  'cash_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    cashSessionId: uuid('cash_session_id')
      .notNull()
      .references(() => cashSessions.id),
    direction: ledgerDirectionEnum('direction').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    approvedBy: uuid('approved_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    check('cash_adjustments_amount_positive_check', sql`${table.amount} > 0`),
    uniqueIndex('cash_adjustments_one_per_session_unique').on(
      table.organizationId,
      table.cashSessionId,
    ),
    index('cash_adjustments_org_session_idx').on(table.organizationId, table.cashSessionId),
  ],
);

export type CashAdjustmentRow = typeof cashAdjustments.$inferSelect;
export type NewCashAdjustmentRow = typeof cashAdjustments.$inferInsert;
