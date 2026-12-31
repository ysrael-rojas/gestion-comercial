import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export const counterpartyDocumentTypeEnum = pgEnum('counterparty_document_type', [
  '1',
  '4',
  '6',
  '7',
  '0',
]);

export const counterparties = pgTable(
  'counterparties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    isCustomer: boolean('is_customer').notNull().default(false),
    isSupplier: boolean('is_supplier').notNull().default(false),
    documentType: counterpartyDocumentTypeEnum('document_type').notNull(),
    documentNumber: varchar('document_number', { length: 20 }).notNull(),
    legalName: text('legal_name').notNull(),
    tradeName: text('trade_name'),
    address: text('address'),
    email: text('email'),
    phone: text('phone'),
    paymentTermsDays: integer('payment_terms_days').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    unique('counterparties_org_id_unique').on(table.organizationId, table.id),
    unique('counterparties_org_doc_unique').on(
      table.organizationId,
      table.documentType,
      table.documentNumber,
    ),
    check('counterparties_role_check', sql`${table.isCustomer} OR ${table.isSupplier}`),
    check('counterparties_payment_terms_check', sql`${table.paymentTermsDays} >= 0`),
    index('counterparties_org_idx').on(table.organizationId),
  ],
);

export type CounterpartyRow = typeof counterparties.$inferSelect;
export type NewCounterpartyRow = typeof counterparties.$inferInsert;
