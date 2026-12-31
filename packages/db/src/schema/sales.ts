import { sql } from 'drizzle-orm';
import {
  bigint,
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
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { counterparties } from './counterparties.js';
import { organizations, voucherTypeEnum } from './organizations.js';

export const documentStatusEnum = pgEnum('document_status', ['draft', 'confirmed', 'voided']);

export const documentOriginEnum = pgEnum('document_origin', ['this_system', 'external']);

export const sunatStatusEnum = pgEnum('sunat_status', [
  'not_applicable',
  'pending',
  'accepted',
  'observed',
  'rejected',
  'voided',
]);

export const paymentConditionEnum = pgEnum('payment_condition', ['cash', 'credit']);

export const sales = pgTable(
  'sales',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    internalNumber: bigint('internal_number', { mode: 'number' }).notNull(),
    voucherType: voucherTypeEnum('voucher_type').notNull(),
    series: char('series', { length: 4 }),
    correlativo: integer('correlativo'),
    issueDate: date('issue_date', { mode: 'string' }).notNull(),
    counterpartyId: uuid('counterparty_id'),
    currency: char('currency', { length: 3 }).notNull().default('PEN'),
    exchangeRate: numeric('exchange_rate', { precision: 16, scale: 4 }),
    subtotal: numeric('subtotal', { precision: 16, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0.00'),
    igvRate: numeric('igv_rate', { precision: 5, scale: 4 }).notNull().default('0.1800'),
    igvAmount: numeric('igv_amount', { precision: 16, scale: 2 }).notNull(),
    otherTaxesAmount: numeric('other_taxes_amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0.00'),
    total: numeric('total', { precision: 16, scale: 2 }).notNull(),
    paymentCondition: paymentConditionEnum('payment_condition').notNull().default('cash'),
    creditDueDate: date('credit_due_date', { mode: 'string' }),
    installmentCount: integer('installment_count').notNull().default(1),
    status: documentStatusEnum('status').notNull().default('draft'),
    idempotencyKey: text('idempotency_key'),
    notes: text('notes'),

    origin: documentOriginEnum('origin').notNull().default('this_system'),
    sunatStatus: sunatStatusEnum('sunat_status').notNull().default('not_applicable'),
    cdrUrl: text('cdr_url'),
    cpeHash: varchar('cpe_hash', { length: 64 }),
    xmlUrl: text('xml_url'),
    oseProvider: text('ose_provider'),
    sunatResponse: jsonb('sunat_response').$type<Record<string, unknown> | null>(),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    updatedBy: uuid('updated_by'),
  },
  (table) => [
    unique('sales_org_id_unique').on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.counterpartyId],
      foreignColumns: [counterparties.organizationId, counterparties.id],
      name: 'sales_org_counterparty_fk',
    }),
    unique('sales_org_internal_number_unique').on(table.organizationId, table.internalNumber),
    uniqueIndex('sales_org_voucher_number_unique')
      .on(table.organizationId, table.voucherType, table.series, table.correlativo)
      .where(sql`${table.correlativo} IS NOT NULL`),
    uniqueIndex('sales_org_idempotency_key_unique')
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index('sales_org_issue_date_idx').on(table.organizationId, table.issueDate.desc()),
    index('sales_org_counterparty_idx').on(table.organizationId, table.counterpartyId),
    index('sales_org_status_issue_date_idx').on(
      table.organizationId,
      table.status,
      table.issueDate.desc(),
    ),
    index('sales_org_created_by_issue_date_idx').on(
      table.organizationId,
      table.createdBy,
      table.issueDate.desc(),
    ),
    check(
      'sales_discount_rate_series_check',
      sql`${table.discountAmount} <= ${table.subtotal} AND ${table.igvRate} >= 0 AND ${table.igvRate} < 1 AND ((${table.series} IS NULL) = (${table.correlativo} IS NULL))`,
    ),
    check(
      'sales_total_consistent',
      sql`${table.subtotal} - ${table.discountAmount} + ${table.igvAmount} + ${table.otherTaxesAmount} = ${table.total}`,
    ),
    check('sales_currency_check', sql`${table.currency} IN ('PEN', 'USD')`),
    check(
      'sales_currency_exchange_rate_check',
      sql`${table.currency} = 'PEN' OR ${table.exchangeRate} IS NOT NULL`,
    ),
    check(
      'sales_exchange_rate_positive_check',
      sql`${table.exchangeRate} IS NULL OR ${table.exchangeRate} > 0`,
    ),
    check(
      'sales_sunat_status_requires_number_check',
      sql`${table.sunatStatus} = 'not_applicable' OR (${table.series} IS NOT NULL AND ${table.correlativo} IS NOT NULL)`,
    ),
    check(
      'sales_non_voided_requires_counterparty_check',
      sql`${table.status} = 'voided' OR ${table.counterpartyId} IS NOT NULL`,
    ),
    check(
      'sales_amounts_non_negative_check',
      sql`${table.subtotal} >= 0 AND ${table.discountAmount} >= 0 AND ${table.igvAmount} >= 0 AND ${table.otherTaxesAmount} >= 0 AND ${table.total} >= 0`,
    ),
    check(
      'sales_correlativo_positive_check',
      sql`${table.correlativo} IS NULL OR ${table.correlativo} >= 1`,
    ),
    check(
      'sales_installment_count_range_check',
      sql`${table.installmentCount} >= 1 AND ${table.installmentCount} <= 60`,
    ),
    check(
      'sales_payment_condition_consistent_check',
      sql`(${table.paymentCondition} = 'cash' AND ${table.installmentCount} = 1 AND ${table.creditDueDate} IS NULL) OR (${table.paymentCondition} = 'credit' AND ${table.creditDueDate} IS NOT NULL AND ${table.creditDueDate} >= ${table.issueDate})`,
    ),
  ],
);

export type SaleRow = typeof sales.$inferSelect;
export type NewSaleRow = typeof sales.$inferInsert;
