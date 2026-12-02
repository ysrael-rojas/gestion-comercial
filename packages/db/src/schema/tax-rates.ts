import { sql } from 'drizzle-orm';
import { check, date, numeric, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const taxKindEnum = pgEnum('tax_kind', ['igv']);

export const taxRates = pgTable(
  'tax_rates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: taxKindEnum('kind').notNull(),
    rate: numeric('rate', { precision: 5, scale: 4 }).notNull(),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    legalReference: text('legal_reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    check(
      'tax_rates_valid_dates_check',
      sql`${table.validTo} IS NULL OR ${table.validTo} >= ${table.validFrom}`,
    ),
    check('tax_rates_rate_range_check', sql`${table.rate} >= 0 AND ${table.rate} < 1`),
  ],
);

export type TaxRateRow = typeof taxRates.$inferSelect;
export type NewTaxRateRow = typeof taxRates.$inferInsert;
