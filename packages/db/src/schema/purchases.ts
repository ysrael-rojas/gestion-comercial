import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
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
import {
  documentOriginEnum,
  documentStatusEnum,
  paymentConditionEnum,
  sunatStatusEnum,
} from './sales.js';

export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    internalNumber: bigint('internal_number', { mode: 'number' }).notNull(),
    supplierId: uuid('supplier_id').notNull(),
    voucherType: voucherTypeEnum('voucher_type').notNull(),
    series: char('series', { length: 4 }).notNull(),
    correlativo: integer('correlativo').notNull(),
    issueDate: date('issue_date', { mode: 'string' }).notNull(),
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
    isCreditFiscal: boolean('is_credit_fiscal').notNull().default(false),
    status: documentStatusEnum('status').notNull().default('confirmed'),
    idempotencyKey: text('idempotency_key'),
    notes: text('notes'),

    // Reservados para Slice 13
    detraccionAmount: numeric('detraccion_amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0.00'),
    detraccionRate: numeric('detraccion_rate', { precision: 5, scale: 4 }),
    detraccionBankAccount: text('detraccion_bank_account'),
    retencionAmount: numeric('retencion_amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0.00'),
    percepcionAmount: numeric('percepcion_amount', { precision: 16, scale: 2 })
      .notNull()
      .default('0.00'),

    origin: documentOriginEnum('origin').notNull().default('external'),
    sunatStatus: sunatStatusEnum('sunat_status').notNull().default('accepted'),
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
    unique('purchases_org_id_unique').on(table.organizationId, table.id),
    foreignKey({
      columns: [table.organizationId, table.supplierId],
      foreignColumns: [counterparties.organizationId, counterparties.id],
      name: 'purchases_org_supplier_fk',
    }),
    unique('purchases_org_internal_number_unique').on(table.organizationId, table.internalNumber),
    unique('purchases_org_supplier_voucher_unique').on(
      table.organizationId,
      table.supplierId,
      table.voucherType,
      table.series,
      table.correlativo,
    ),
    uniqueIndex('purchases_org_idempotency_key_unique')
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    index('purchases_org_issue_date_idx').on(table.organizationId, table.issueDate.desc()),
    index('purchases_org_supplier_idx').on(table.organizationId, table.supplierId),
    index('purchases_org_status_issue_date_idx').on(
      table.organizationId,
      table.status,
      table.issueDate.desc(),
    ),
    check(
      'purchases_discount_rates_check',
      sql`${table.discountAmount} <= ${table.subtotal} AND ${table.igvRate} >= 0 AND ${table.igvRate} < 1 AND (${table.detraccionRate} IS NULL OR (${table.detraccionRate} >= 0 AND ${table.detraccionRate} < 1)) AND ${table.detraccionAmount} <= ${table.total}`,
    ),
    check(
      'purchases_total_consistent',
      sql`${table.subtotal} - ${table.discountAmount} + ${table.igvAmount} + ${table.otherTaxesAmount} = ${table.total}`,
    ),
    check('purchases_currency_check', sql`${table.currency} IN ('PEN', 'USD')`),
    check(
      'purchases_currency_exchange_rate_check',
      sql`${table.currency} = 'PEN' OR ${table.exchangeRate} IS NOT NULL`,
    ),
    check(
      'purchases_exchange_rate_positive_check',
      sql`${table.exchangeRate} IS NULL OR ${table.exchangeRate} > 0`,
    ),
    check(
      'purchases_amounts_non_negative_check',
      sql`${table.subtotal} >= 0 AND ${table.discountAmount} >= 0 AND ${table.igvAmount} >= 0 AND ${table.otherTaxesAmount} >= 0 AND ${table.total} >= 0 AND ${table.detraccionAmount} >= 0 AND ${table.retencionAmount} >= 0 AND ${table.percepcionAmount} >= 0`,
    ),
    check('purchases_correlativo_positive_check', sql`${table.correlativo} >= 1`),
    check(
      'purchases_installment_count_range_check',
      sql`${table.installmentCount} >= 1 AND ${table.installmentCount} <= 60`,
    ),
    check(
      'purchases_payment_condition_consistent_check',
      sql`(${table.paymentCondition} = 'cash' AND ${table.installmentCount} = 1 AND ${table.creditDueDate} IS NULL) OR (${table.paymentCondition} = 'credit' AND ${table.creditDueDate} IS NOT NULL AND ${table.creditDueDate} >= ${table.issueDate})`,
    ),
  ],
);

export type PurchaseRow = typeof purchases.$inferSelect;
export type NewPurchaseRow = typeof purchases.$inferInsert;
