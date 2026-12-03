import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const legalThresholdKindEnum = pgEnum('legal_threshold_kind', [
  'banking_law',
  'unidentified_boleta',
  'uit',
]);

export const legalThresholds = pgTable(
  'legal_thresholds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: legalThresholdKindEnum('kind').notNull(),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('PEN'),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    legalReference: text('legal_reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    check(
      'legal_thresholds_valid_dates_check',
      sql`${table.validTo} IS NULL OR ${table.validTo} >= ${table.validFrom}`,
    ),
    check('legal_thresholds_amount_check', sql`${table.amount} > 0`),
  ],
);

export type LegalThresholdRow = typeof legalThresholds.$inferSelect;
export type NewLegalThresholdRow = typeof legalThresholds.$inferInsert;
