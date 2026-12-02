import { sql } from 'drizzle-orm';
import { check, index, numeric, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { paymentObligations } from './payment-obligations.js';
import { payments } from './payments.js';

// Append-only: la reversión marca payments.status = 'reversed' sin borrar asignaciones históricas.
export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    obligationId: uuid('obligation_id')
      .notNull()
      .references(() => paymentObligations.id),
    allocatedAmount: numeric('allocated_amount', { precision: 16, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('payment_allocations_org_payment_idx').on(table.organizationId, table.paymentId),
    index('payment_allocations_org_obligation_idx').on(table.organizationId, table.obligationId),
    check('payment_allocations_positive_check', sql`${table.allocatedAmount} > 0`),
  ],
);

export type PaymentAllocationRow = typeof paymentAllocations.$inferSelect;
export type NewPaymentAllocationRow = typeof paymentAllocations.$inferInsert;
