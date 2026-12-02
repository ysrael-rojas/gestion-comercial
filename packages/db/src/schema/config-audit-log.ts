import { sql } from 'drizzle-orm';
import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

export const auditActionEnum = pgEnum('audit_action', ['create', 'update', 'delete', 'revert']);

export const configAuditLog = pgTable(
  'config_audit_log',
  {
    id: uuid('id').primaryKey().default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    action: auditActionEnum('action').notNull(),
    changes: jsonb('changes').$type<Record<string, unknown>>().notNull(),
    reason: text('reason'),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    changedBy: uuid('changed_by').notNull(),
  },
  (table) => [
    index('config_audit_log_org_entity_changed_idx').on(
      table.organizationId,
      table.entityType,
      table.changedAt.desc(),
    ),
  ],
);

export type ConfigAuditLogRow = typeof configAuditLog.$inferSelect;
export type NewConfigAuditLogRow = typeof configAuditLog.$inferInsert;
