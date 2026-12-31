import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export const accountKindEnum = pgEnum('account_kind', ['cash_box', 'bank', 'wallet', 'card']);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    kind: accountKindEnum('kind').notNull(),
    name: text('name').notNull(),
    bankName: text('bank_name'),
    accountNumber: text('account_number'),
    cci: varchar('cci', { length: 20 }),
    currency: char('currency', { length: 3 }).notNull().default('PEN'),
    openingBalance: numeric('opening_balance', { precision: 16, scale: 2 })
      .notNull()
      .default('0.00'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    unique('accounts_org_id_unique').on(table.organizationId, table.id),
    unique('accounts_org_name_unique').on(table.organizationId, table.name),
    index('accounts_org_idx').on(table.organizationId),
    check('accounts_cci_format_check', sql`${table.cci} IS NULL OR ${table.cci} ~ '^[0-9]{20}$'`),
    check('accounts_currency_check', sql`${table.currency} IN ('PEN', 'USD')`),
  ],
);

export type AccountRow = typeof accounts.$inferSelect;
export type NewAccountRow = typeof accounts.$inferInsert;
