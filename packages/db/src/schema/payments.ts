import { sql } from 'drizzle-orm';
import {
  char,
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';
import { counterparties } from './counterparties.js';
import { organizations } from './organizations.js';
import { paymentDirectionEnum } from './payment-enums.js';
import { paymentMethodEnum } from './payment-method-configs.js';
import { paymentReceipts } from './payment-receipts.js';
import { purchases } from './purchases.js';
import { sales } from './sales.js';

export { paymentDirectionEnum };

export const paymentKindEnum = pgEnum('payment_kind', ['sale', 'purchase']);

export const paymentStatusEnum = pgEnum('payment_status', ['settled', 'reversed']);

// Append-only en importes/referencias; únicamente `status` puede pasar de 'settled' a 'reversed'.
export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    direction: paymentDirectionEnum('direction').notNull(),
    kind: paymentKindEnum('kind').notNull(),
    saleId: uuid('sale_id'),
    purchaseId: uuid('purchase_id'),
    counterpartyId: uuid('counterparty_id'),
    receiptId: uuid('receipt_id'),
    accountId: uuid('account_id').notNull(),
    method: paymentMethodEnum('method').notNull(),
    referenceNumber: text('reference_number'),
    amount: numeric('amount', { precision: 16, scale: 2 }).notNull(),
    currency: char('currency', { length: 3 }).notNull().default('PEN'),
    exchangeRate: numeric('exchange_rate', { precision: 16, scale: 4 }),
    paymentDate: date('payment_date', { mode: 'string' }).notNull(),
    status: paymentStatusEnum('status').notNull().default('settled'),
    idempotencyKey: text('idempotency_key').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
  },
  (table) => [
    unique('payments_org_id_unique').on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.saleId],
      foreignColumns: [sales.organizationId, sales.id],
      name: 'payments_org_sale_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.purchaseId],
      foreignColumns: [purchases.organizationId, purchases.id],
      name: 'payments_org_purchase_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.counterpartyId],
      foreignColumns: [counterparties.organizationId, counterparties.id],
      name: 'payments_org_counterparty_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.receiptId],
      foreignColumns: [paymentReceipts.organizationId, paymentReceipts.id],
      name: 'payments_org_receipt_fk',
    }),
    foreignKey({
      columns: [table.organizationId, table.accountId],
      foreignColumns: [accounts.organizationId, accounts.id],
      name: 'payments_org_account_fk',
    }),
    unique('payments_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    index('payments_org_date_idx').on(table.organizationId, table.paymentDate.desc()),
    index('payments_org_sale_idx').on(table.organizationId, table.saleId),
    index('payments_org_purchase_idx').on(table.organizationId, table.purchaseId),
    index('payments_org_counterparty_idx').on(table.organizationId, table.counterpartyId),
    index('payments_org_receipt_idx').on(table.organizationId, table.receiptId),
    index('payments_org_creator_date_idx').on(
      table.organizationId,
      table.createdBy,
      table.paymentDate.desc(),
    ),
    index('payments_org_account_date_idx').on(
      table.organizationId,
      table.accountId,
      table.paymentDate.desc(),
    ),
    index('payments_org_created_at_idx').on(table.organizationId, table.createdAt.desc()),
    check(
      'payments_direction_kind_consistent_check',
      sql`(${table.direction} = 'in' AND ${table.kind} = 'sale' AND ${table.purchaseId} IS NULL) OR (${table.direction} = 'out' AND ${table.kind} = 'purchase' AND ${table.saleId} IS NULL)`,
    ),
    check(
      'payments_at_most_one_doc_check',
      sql`NOT (${table.saleId} IS NOT NULL AND ${table.purchaseId} IS NOT NULL)`,
    ),
    check(
      'payments_doc_or_counterparty_check',
      sql`${table.saleId} IS NOT NULL OR ${table.purchaseId} IS NOT NULL OR ${table.counterpartyId} IS NOT NULL`,
    ),
    check('payments_amount_positive_check', sql`${table.amount} > 0`),
    check('payments_currency_check', sql`${table.currency} IN ('PEN', 'USD')`),
    check(
      'payments_currency_exchange_rate_check',
      sql`${table.currency} = 'PEN' OR ${table.exchangeRate} IS NOT NULL`,
    ),
    check(
      'payments_exchange_rate_positive_check',
      sql`${table.exchangeRate} IS NULL OR ${table.exchangeRate} > 0`,
    ),
  ],
);

export type PaymentRow = typeof payments.$inferSelect;
export type NewPaymentRow = typeof payments.$inferInsert;
