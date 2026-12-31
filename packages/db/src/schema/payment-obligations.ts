import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { purchases } from './purchases.js';
import { sales } from './sales.js';

export const obligationKindEnum = pgEnum('obligation_kind', ['receivable', 'payable']);

export const obligationStatusEnum = pgEnum('obligation_status', ['pending', 'partial', 'settled']);

export const paymentObligations = pgTable(
  'payment_obligations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    kind: obligationKindEnum('kind').notNull(),
    saleId: uuid('sale_id'),
    purchaseId: uuid('purchase_id'),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    expectedAmount: numeric('expected_amount', { precision: 16, scale: 2 }).notNull(),
    status: obligationStatusEnum('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    unique('payment_obligations_org_id_unique').on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.saleId],
      foreignColumns: [sales.organizationId, sales.id],
      name: 'payment_obligations_org_sale_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.purchaseId],
      foreignColumns: [purchases.organizationId, purchases.id],
      name: 'payment_obligations_org_purchase_fk',
    }),
    index('payment_obligations_org_sale_idx').on(table.organizationId, table.saleId),
    index('payment_obligations_org_purchase_idx').on(table.organizationId, table.purchaseId),
    index('payment_obligations_org_status_due_idx').on(
      table.organizationId,
      table.status,
      table.dueDate,
    ),
    index('payment_obligations_org_kind_status_due_idx').on(
      table.organizationId,
      table.kind,
      table.status,
      table.dueDate,
    ),
    check(
      'payment_obligations_kind_doc_consistent_check',
      sql`(${table.kind} = 'receivable' AND ${table.saleId} IS NOT NULL AND ${table.purchaseId} IS NULL) OR (${table.kind} = 'payable' AND ${table.purchaseId} IS NOT NULL AND ${table.saleId} IS NULL)`,
    ),
    check(
      'payment_obligations_exactly_one_doc_check',
      sql`(${table.saleId} IS NULL) <> (${table.purchaseId} IS NULL)`,
    ),
    check('payment_obligations_expected_positive_check', sql`${table.expectedAmount} > 0`),
  ],
);

export type PaymentObligationRow = typeof paymentObligations.$inferSelect;
export type NewPaymentObligationRow = typeof paymentObligations.$inferInsert;
