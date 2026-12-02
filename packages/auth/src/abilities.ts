import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability';
import type { AppRole } from './roles.js';

export type AppAction = 'manage' | 'create' | 'read' | 'update' | 'delete' | 'void' | 'export';

export type AppSubject =
  | 'all'
  | 'Organization'
  | 'VoucherSeries'
  | 'TaxRate'
  | 'LegalThreshold'
  | 'ConfigAuditLog'
  | 'Account'
  | 'LedgerEntry'
  | 'CashSession'
  | 'CashAdjustment'
  | 'Counterparty'
  | 'Sale'
  | 'HistoricalSale'
  | 'Purchase'
  | 'Payment'
  | 'Report'
  | 'User';

export type AppAbility = MongoAbility<[AppAction, AppSubject]>;

export interface AbilityContext {
  role: AppRole;
  userId: string;
  organizationId: string;
}

export function defineAbilityFor(ctx: AbilityContext): AppAbility {
  const { can, cannot, build } = new AbilityBuilder<AppAbility>(createMongoAbility);

  switch (ctx.role) {
    case 'admin':
      can('manage', 'all');
      break;
    case 'cashier':
      can(['read', 'create', 'update'], ['CashSession', 'Payment', 'Counterparty', 'Sale']);
      can(['read', 'create'], 'HistoricalSale');
      can('read', ['Account', 'LedgerEntry', 'Purchase', 'Report']);
      can('create', 'LedgerEntry');
      cannot('void', 'all');
      cannot('create', 'CashAdjustment');
      break;
    case 'seller':
      can(['create', 'read'], 'Sale');
      can(['create', 'read'], 'Counterparty');
      can(['create', 'read'], 'Payment');
      break;
    case 'accountant':
      can('read', 'all');
      can('export', 'Report');
      break;
  }

  return build();
}
