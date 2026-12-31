import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { cashAdjustments } from './cash-adjustments.js';
import { cashSessions } from './cash-sessions.js';
import { ledgerDirectionEnum, ledgerSourceTypeEnum } from './ledger-enums.js';
import { organizations } from './organizations.js';
import { payments } from './payments.js';

export { ledgerDirectionEnum, ledgerSourceTypeEnum } from './ledger-enums.js';

// Append-only: sin updated_at ni updated_by.
export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    accountId: uuid('account_id').notNull(),
    direction: ledgerDirectionEnum('direction').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    businessDate: date('business_date', { mode: 'string' }).notNull(),
    sourceType: ledgerSourceTypeEnum('source_type').notNull(),
    sourcePaymentId: uuid('source_payment_id'),
    sourceCashSessionId: uuid('source_cash_session_id'),
    sourceAdjustmentId: uuid('source_adjustment_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.accountId],
      foreignColumns: [accounts.organizationId, accounts.id],
      name: 'ledger_entries_org_account_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.sourcePaymentId],
      foreignColumns: [payments.organizationId, payments.id],
      name: 'ledger_entries_org_source_payment_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.sourceCashSessionId],
      foreignColumns: [cashSessions.organizationId, cashSessions.id],
      name: 'ledger_entries_org_source_cash_session_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.sourceAdjustmentId],
      foreignColumns: [cashAdjustments.organizationId, cashAdjustments.id],
      name: 'ledger_entries_org_source_adjustment_fk',
    }),
    unique('ledger_entries_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    index('ledger_entries_org_account_date_idx').on(
      table.organizationId,
      table.accountId,
      table.businessDate,
    ),
    index('ledger_entries_org_date_idx').on(table.organizationId, table.businessDate),
    index('ledger_entries_org_occurred_at_idx').on(table.organizationId, table.occurredAt.desc()),
    index('ledger_entries_org_source_payment_idx')
      .on(table.organizationId, table.sourcePaymentId)
      .where(sql`${table.sourcePaymentId} IS NOT NULL`),
    index('ledger_entries_org_source_cash_session_idx')
      .on(table.organizationId, table.sourceCashSessionId)
      .where(sql`${table.sourceCashSessionId} IS NOT NULL`),
    index('ledger_entries_org_source_adjustment_idx')
      .on(table.organizationId, table.sourceAdjustmentId)
      .where(sql`${table.sourceAdjustmentId} IS NOT NULL`),
    check('ledger_entries_amount_positive_check', sql`${table.amount} > 0`),
    check('ledger_entries_currency_check', sql`${table.currency} IN ('PEN', 'USD')`),
    check(
      'ledger_entries_source_consistent_check',
      sql`(
        (${table.sourceType} = 'payment'      AND ${table.sourcePaymentId}      IS NOT NULL AND ${table.sourceCashSessionId} IS NULL     AND ${table.sourceAdjustmentId} IS NULL) OR
        (${table.sourceType} = 'cash_session' AND ${table.sourceCashSessionId} IS NOT NULL AND ${table.sourcePaymentId}      IS NULL     AND ${table.sourceAdjustmentId} IS NULL) OR
        (${table.sourceType} = 'adjustment'   AND ${table.sourceAdjustmentId}   IS NOT NULL AND ${table.sourcePaymentId}      IS NULL     AND ${table.sourceCashSessionId} IS NULL) OR
        (${table.sourceType} = 'manual'       AND ${table.sourcePaymentId}      IS NULL     AND ${table.sourceCashSessionId} IS NULL     AND ${table.sourceAdjustmentId} IS NULL)
      )`,
    ),
  ],
);

export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;
export type NewLedgerEntryRow = typeof ledgerEntries.$inferInsert;
