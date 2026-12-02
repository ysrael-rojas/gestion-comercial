import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organization } from './auth.js';

export const taxRegimeEnum = pgEnum('tax_regime', ['nrus', 'rer', 'mype_tributario', 'general']);

export const voucherTypeEnum = pgEnum('voucher_type', ['01', '03', '07', '08', '12']);

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    authOrganizationId: uuid('auth_organization_id')
      .notNull()
      .unique()
      .references(() => organization.id),
    legalName: text('legal_name').notNull(),
    tradeName: text('trade_name'),
    ruc: varchar('ruc', { length: 11 }).notNull().unique(),
    taxRegime: taxRegimeEnum('tax_regime').notNull().default('mype_tributario'),
    establishmentCode: char('establishment_code', { length: 4 }).notNull().default('0000'),
    economicActivity: text('economic_activity'),
    address: text('address'),
    phone: text('phone'),
    email: text('email'),
    logoUrl: text('logo_url'),
    defaultVoucherType: voucherTypeEnum('default_voucher_type').notNull().default('03'),
    isSetupComplete: boolean('is_setup_complete').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    check('organizations_ruc_format_check', sql`${table.ruc} ~ '^(10|15|16|17|20)[0-9]{9}$'`),
  ],
);

export type OrganizationRow = typeof organizations.$inferSelect;
export type NewOrganizationRow = typeof organizations.$inferInsert;
