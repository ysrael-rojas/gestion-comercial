import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export const paymentMethodEnum = pgEnum('payment_method', [
  '001',
  '003',
  '005',
  '006',
  '007',
  '008',
  '009',
  '013',
  '014',
  'yape',
  'plin',
]);

export const paymentMethodConfigs = pgTable(
  'payment_method_configs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    method: paymentMethodEnum('method').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(100),
    requiresReference: boolean('requires_reference').notNull().default(false),
    labelOverride: text('label_override'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
  },
  (table) => [
    unique('payment_method_configs_org_method_unique').on(table.organizationId, table.method),
    index('payment_method_configs_org_order_idx').on(table.organizationId, table.displayOrder),
  ],
);

export type PaymentMethodConfigRow = typeof paymentMethodConfigs.$inferSelect;
export type NewPaymentMethodConfigRow = typeof paymentMethodConfigs.$inferInsert;
