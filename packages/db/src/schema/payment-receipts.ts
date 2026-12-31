import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { counterparties } from './counterparties.js';
import { organizations } from './organizations.js';
import { paymentDirectionEnum } from './payment-enums.js';
import { purchases } from './purchases.js';
import { sales } from './sales.js';

export const paymentReceiptStatusEnum = pgEnum('payment_receipt_status', ['issued', 'voided']);

export const paymentReceipts = pgTable(
  'payment_receipts',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    receiptNumber: text('receipt_number').notNull(),
    sequenceNumber: integer('sequence_number').notNull(),
    direction: paymentDirectionEnum('direction').notNull(),
    saleId: uuid('sale_id'),
    purchaseId: uuid('purchase_id'),
    counterpartyId: uuid('counterparty_id'),
    paymentDate: date('payment_date', { mode: 'string' }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('PEN'),
    totalAmount: numeric('total_amount', { precision: 16, scale: 2 }).notNull(),
    status: paymentReceiptStatusEnum('status').notNull().default('issued'),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedReason: text('voided_reason'),
    snapshotJson: jsonb('snapshot_json').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    unique('payment_receipts_org_id_unique').on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.saleId],
      foreignColumns: [sales.organizationId, sales.id],
      name: 'payment_receipts_org_sale_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.purchaseId],
      foreignColumns: [purchases.organizationId, purchases.id],
      name: 'payment_receipts_org_purchase_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.counterpartyId],
      foreignColumns: [counterparties.organizationId, counterparties.id],
      name: 'payment_receipts_org_counterparty_fk',
    }),
    unique('payment_receipts_org_number_unique').on(table.organizationId, table.receiptNumber),
    unique('payment_receipts_org_seq_unique').on(table.organizationId, table.sequenceNumber),
    unique('payment_receipts_org_idempotency_unique').on(
      table.organizationId,
      table.idempotencyKey,
    ),
    index('payment_receipts_org_sale_idx').on(table.organizationId, table.saleId),
    index('payment_receipts_org_purchase_idx').on(table.organizationId, table.purchaseId),
    index('payment_receipts_org_counterparty_idx').on(table.organizationId, table.counterpartyId),
    index('payment_receipts_org_created_at_idx').on(table.organizationId, table.createdAt.desc()),
    index('payment_receipts_org_dir_status_date_idx').on(
      table.organizationId,
      table.direction,
      table.status,
      table.paymentDate.desc(),
    ),
    check(
      'payment_receipts_voided_and_ref_check',
      sql`(${table.status} <> 'voided' OR ${table.voidedAt} IS NOT NULL) AND (${table.saleId} IS NOT NULL OR ${table.purchaseId} IS NOT NULL OR ${table.counterpartyId} IS NOT NULL)`,
    ),
    check('payment_receipts_total_positive_check', sql`${table.totalAmount} > 0`),
    check('payment_receipts_seq_positive_check', sql`${table.sequenceNumber} >= 1`),
    check('payment_receipts_currency_check', sql`${table.currency} IN ('PEN', 'USD')`),
    check(
      'payment_receipts_at_most_one_doc_check',
      sql`NOT (${table.saleId} IS NOT NULL AND ${table.purchaseId} IS NOT NULL)`,
    ),
  ],
);

export type PaymentReceiptRow = typeof paymentReceipts.$inferSelect;
export type NewPaymentReceiptRow = typeof paymentReceipts.$inferInsert;
