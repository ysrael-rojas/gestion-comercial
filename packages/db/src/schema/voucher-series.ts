import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  date,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations, voucherTypeEnum } from './organizations.js';

export const numberingModeEnum = pgEnum('numbering_mode', ['auto', 'manual']);

export const voucherSeries = pgTable(
  'voucher_series',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    voucherType: voucherTypeEnum('voucher_type').notNull(),
    series: char('series', { length: 4 }).notNull(),
    numberingMode: numberingModeEnum('numbering_mode').notNull().default('auto'),
    startingCorrelativo: integer('starting_correlativo').notNull().default(1),
    lastUsedCorrelativo: integer('last_used_correlativo').notNull().default(0),
    validFrom: date('valid_from', { mode: 'string' }).notNull(),
    validTo: date('valid_to', { mode: 'string' }),
    isDefault: boolean('is_default').notNull().default(false),
    externalSystem: text('external_system'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    unique('voucher_series_org_type_series_unique').on(
      table.organizationId,
      table.voucherType,
      table.series,
    ),
    uniqueIndex('voucher_series_default_active_unique')
      .on(table.organizationId, table.voucherType)
      .where(sql`${table.isDefault} = true AND ${table.validTo} IS NULL`),
    check(
      'voucher_series_correlativo_check',
      sql`${table.lastUsedCorrelativo} >= ${table.startingCorrelativo} - 1`,
    ),
    check('voucher_series_starting_min_check', sql`${table.startingCorrelativo} >= 1`),
    check(
      'voucher_series_valid_dates_check',
      sql`${table.validTo} IS NULL OR ${table.validTo} >= ${table.validFrom}`,
    ),
  ],
);

export type VoucherSeriesRow = typeof voucherSeries.$inferSelect;
export type NewVoucherSeriesRow = typeof voucherSeries.$inferInsert;
