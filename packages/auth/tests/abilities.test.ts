import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  AbilitiesGuard,
  CHECK_ABILITIES_KEY,
  defineAbilityFor,
  type RequiredAbilityRule,
} from '../src/index.js';

const BASE_CTX = {
  userId: '00000000-0000-4000-8000-000000000001',
  organizationId: '00000000-0000-4000-8000-000000000002',
};

function makeContext(params: {
  rules?: RequiredAbilityRule[];
  classRules?: RequiredAbilityRule[];
  ability?: ReturnType<typeof defineAbilityFor>;
}): ExecutionContext {
  const handler = () => undefined;
  class FakeController {}

  if (params.rules) {
    Reflect.defineMetadata(CHECK_ABILITIES_KEY, params.rules, handler);
  }
  if (params.classRules) {
    Reflect.defineMetadata(CHECK_ABILITIES_KEY, params.classRules, FakeController);
  }

  return {
    getHandler: () => handler,
    getClass: () => FakeController,
    switchToHttp: () => ({
      getRequest: () => ({ appAbility: params.ability }),
    }),
  } as unknown as ExecutionContext;
}

describe('defineAbilityFor (RBAC matrix)', () => {
  it('grants admin full management across all subjects', () => {
    const ability = defineAbilityFor({ ...BASE_CTX, role: 'admin' });
    expect(ability.can('manage', 'all')).toBe(true);
    expect(ability.can('void', 'Sale')).toBe(true);
    expect(ability.can('reverse', 'Payment')).toBe(true);
    expect(ability.can('create', 'CashAdjustment')).toBe(true);
    expect(ability.can('export', 'Report')).toBe(true);
    expect(ability.can('update', 'User')).toBe(true);
  });

  it('scopes cashier to operational flows without void, reverse, or cash adjustments', () => {
    const ability = defineAbilityFor({ ...BASE_CTX, role: 'cashier' });
    expect(ability.can('create', 'Sale')).toBe(true);
    expect(ability.can('create', 'HistoricalSale')).toBe(true);
    expect(ability.can('create', 'Purchase')).toBe(true);
    expect(ability.can('create', 'OutgoingPayment')).toBe(true);
    expect(ability.can('create', 'CashSession')).toBe(true);
    expect(ability.can('read', 'Account')).toBe(true);
    expect(ability.can('read', 'Report')).toBe(true);

    expect(ability.can('void', 'Sale')).toBe(false);
    expect(ability.can('reverse', 'Payment')).toBe(false);
    expect(ability.can('create', 'CashAdjustment')).toBe(false);
    expect(ability.can('export', 'Report')).toBe(false);
    expect(ability.can('update', 'Organization')).toBe(false);
  });

  it('scopes seller to sales, customers, payments, and obligations only', () => {
    const ability = defineAbilityFor({ ...BASE_CTX, role: 'seller' });
    expect(ability.can('create', 'Sale')).toBe(true);
    expect(ability.can('read', 'Sale')).toBe(true);
    expect(ability.can('create', 'Counterparty')).toBe(true);
    expect(ability.can('create', 'Payment')).toBe(true);
    expect(ability.can('read', 'PaymentObligation')).toBe(true);
    expect(ability.can('read', 'PaymentMethodConfig')).toBe(true);

    expect(ability.can('create', 'Purchase')).toBe(false);
    expect(ability.can('read', 'Purchase')).toBe(false);
    expect(ability.can('read', 'CashSession')).toBe(false);
    expect(ability.can('read', 'Report')).toBe(false);
    expect(ability.can('reverse', 'Payment')).toBe(false);
    expect(ability.can('void', 'Sale')).toBe(false);
  });

  it('gives accountant read-only access plus report export', () => {
    const ability = defineAbilityFor({ ...BASE_CTX, role: 'accountant' });
    expect(ability.can('read', 'all')).toBe(true);
    expect(ability.can('export', 'Report')).toBe(true);

    expect(ability.can('create', 'Sale')).toBe(false);
    expect(ability.can('create', 'Purchase')).toBe(false);
    expect(ability.can('create', 'Payment')).toBe(false);
    expect(ability.can('void', 'Sale')).toBe(false);
    expect(ability.can('reverse', 'Payment')).toBe(false);
    expect(ability.can('update', 'Organization')).toBe(false);
  });
});

describe('AbilitiesGuard', () => {
  const guard = new AbilitiesGuard();

  it('allows requests with no required ability rules', () => {
    expect(guard.canActivate(makeContext({}))).toBe(true);
  });

  it('throws ForbiddenException when appAbility is missing', () => {
    const ctx = makeContext({ rules: [{ action: 'read', subject: 'Sale' }] });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('enforces both class-level and handler-level rules', () => {
    const sellerAbility = defineAbilityFor({ ...BASE_CTX, role: 'seller' });
    const ctxAllowed = makeContext({
      classRules: [{ action: 'read', subject: 'Sale' }],
      rules: [{ action: 'create', subject: 'Sale' }],
      ability: sellerAbility,
    });
    expect(guard.canActivate(ctxAllowed)).toBe(true);

    const ctxDenied = makeContext({
      classRules: [{ action: 'read', subject: 'Sale' }],
      rules: [{ action: 'void', subject: 'Sale' }],
      ability: sellerAbility,
    });
    expect(() => guard.canActivate(ctxDenied)).toThrow(ForbiddenException);
  });
});
