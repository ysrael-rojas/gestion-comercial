import type { DenominationCounts } from '@gestion-comercial/domain';
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { organizations } from './organizations.js';

export const cashSessionStatusEnum = pgEnum('cash_session_status', ['open', 'closed']);

export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    accountId: uuid('account_id').notNull(),
    status: cashSessionStatusEnum('status').notNull().default('open'),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
    openedBy: uuid('opened_by').notNull(),
    openingAmount: numeric('opening_amount', { precision: 16, scale: 2 }).notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: uuid('closed_by'),
    expectedAmount: numeric('expected_amount', { precision: 16, scale: 2 }),
    countedAmount: numeric('counted_amount', { precision: 16, scale: 2 }),
    differenceAmount: numeric('difference_amount', { precision: 16, scale: 2 }),
    denominationCounts: jsonb('denomination_counts').$type<DenominationCounts | null>(),
    closingNote: text('closing_note'),
    openIdempotencyKey: text('open_idempotency_key'),
    closeIdempotencyKey: text('close_idempotency_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (table) => [
    unique('cash_sessions_org_id_unique').on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.accountId],
      foreignColumns: [accounts.organizationId, accounts.id],
      name: 'cash_sessions_org_account_fk',
    }),
    uniqueIndex('cash_sessions_one_open_per_account_unique')
      .on(table.organizationId, table.accountId)
      .where(sql`${table.status} = 'open'`),
    uniqueIndex('cash_sessions_org_open_idempotency_unique')
      .on(table.organizationId, table.openIdempotencyKey)
      .where(sql`${table.openIdempotencyKey} IS NOT NULL`),
    uniqueIndex('cash_sessions_org_close_idempotency_unique')
      .on(table.organizationId, table.closeIdempotencyKey)
      .where(sql`${table.closeIdempotencyKey} IS NOT NULL`),
    index('cash_sessions_org_opened_at_idx').on(table.organizationId, table.openedAt),
    check('cash_sessions_opening_amount_non_negative_check', sql`${table.openingAmount} >= 0`),
    check(
      'cash_sessions_counted_difference_check',
      sql`${table.status} = 'open' OR (${table.countedAmount} >= 0 AND ${table.differenceAmount} = ${table.countedAmount} - ${table.expectedAmount})`,
    ),
    check(
      'cash_sessions_closed_fields_consistent_check',
      sql`(${table.status} = 'open' AND ${table.closedAt} IS NULL) OR (${table.status} = 'closed' AND ${table.closedAt} IS NOT NULL AND ${table.closedBy} IS NOT NULL AND ${table.expectedAmount} IS NOT NULL AND ${table.countedAmount} IS NOT NULL AND ${table.differenceAmount} IS NOT NULL)`,
    ),
  ],
);

export type CashSessionRow = typeof cashSessions.$inferSelect;
export type NewCashSessionRow = typeof cashSessions.$inferInsert;
