import { pgEnum } from 'drizzle-orm/pg-core';

export const ledgerDirectionEnum = pgEnum('ledger_direction', ['in', 'out']);

export const ledgerSourceTypeEnum = pgEnum('ledger_source_type', [
  'payment',
  'cash_session',
  'adjustment',
  'manual',
]);
