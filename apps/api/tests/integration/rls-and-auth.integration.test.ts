import { randomUUID } from 'node:crypto';
import { createDb, organizations, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import type { INestApplication } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from '../../src/app.factory.js';
import {
  resolveBetterAuthSecret,
  resolveTrustedOrigins,
} from '../../src/auth/better-auth.config.js';
import { resolveDatabaseUrl } from '../../src/db/database.module.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/shared-pg.js';

describe('Slice 00 integration: PostgreSQL 18 RLS isolation & Better Auth (cookie + Bearer)', () => {
  let testDb: IsolatedTestDb;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;

  beforeAll(async () => {
    testDb = await createIsolatedTestDb('rls-and-auth');
    adminUrl = testDb.adminUrl;
    appUserUrl = testDb.appUserUrl;

    seed = await seedDatabase(adminUrl);

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = appUserUrl;
    process.env.BETTER_AUTH_SECRET = 'integration-test-secret-at-least-32-chars';
    process.env.WEB_URL = 'http://localhost:3000';
    process.env.BETTER_AUTH_URL = 'http://localhost:3001';

    app = await createConfiguredApp();
    await app.listen(0, '127.0.0.1');
    const serverAddress = app.getHttpServer().address();
    if (!serverAddress || typeof serverAddress === 'string') {
      throw new Error('Failed to bind ephemeral port for NestJS app');
    }
    baseUrl = `http://127.0.0.1:${serverAddress.port}`;
  });

  afterAll(async () => {
    await app?.close();
    await testDb?.cleanup();
  });

  it('enforces RLS isolation with NOBYPASSRLS across two organizations', async () => {
    const { pool, db } = createDb(appUserUrl);
    try {
      const withoutContext = await db.select({ id: organizations.id }).from(organizations);
      expect(withoutContext).toHaveLength(0);

      const onlyOrgA = await withOrganization(db, seed.orgA.id, async (tx) =>
        tx.select({ id: organizations.id, ruc: organizations.ruc }).from(organizations),
      );
      expect(onlyOrgA).toEqual([{ id: seed.orgA.id, ruc: seed.orgA.ruc }]);

      const onlyOrgB = await withOrganization(db, seed.orgB.id, async (tx) =>
        tx.select({ id: organizations.id, ruc: organizations.ruc }).from(organizations),
      );
      expect(onlyOrgB).toEqual([{ id: seed.orgB.id, ruc: seed.orgB.ruc }]);
    } finally {
      await pool.end();
    }
  });

  it('returns 200 on /api/v1/health and RFC 9457 problem+json when unauthenticated on /api/v1/me', async () => {
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    expect(healthRes.status).toBe(200);
    const healthBody = (await healthRes.json()) as { status: string; db: string };
    expect(healthBody.status).toBe('ok');
    expect(healthBody.db).toBe('up');

    const unauthRes = await fetch(`${baseUrl}/api/v1/me`);
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('content-type')).toContain('application/problem+json');
    const problem = (await unauthRes.json()) as { status: number; title: string };
    expect(problem.status).toBe(401);
    expect(typeof problem.title).toBe('string');
  });

  it('authenticates User A and User B by cookie and Bearer token without cross-org leakage', async () => {
    const loginARes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        email: seed.users.adminA.email,
        password: 'Admin1234!',
      }),
    });
    expect(loginARes.status).toBe(200);
    const cookieA = loginARes.headers.getSetCookie()[0]?.split(';')[0];
    const tokenA = loginARes.headers.get('set-auth-token');
    expect(cookieA).toBeTruthy();
    expect(tokenA).toBeTruthy();

    const meCookieARes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Cookie: cookieA ?? '' },
    });
    expect(meCookieARes.status).toBe(200);
    const meCookieA = (await meCookieARes.json()) as {
      organizationId: string;
      organizationName: string;
      role: string;
    };
    expect(meCookieA.organizationId).toBe(seed.orgA.id);
    expect(meCookieA.role).toBe('admin');

    const meBearerARes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(meBearerARes.status).toBe(200);
    const meBearerA = (await meBearerARes.json()) as { organizationId: string };
    expect(meBearerA.organizationId).toBe(seed.orgA.id);

    const loginBRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        email: seed.users.adminB.email,
        password: 'Admin1234!',
      }),
    });
    expect(loginBRes.status).toBe(200);
    const tokenB = loginBRes.headers.get('set-auth-token');
    expect(tokenB).toBeTruthy();

    const meBearerBRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(meBearerBRes.status).toBe(200);
    const meBearerB = (await meBearerBRes.json()) as {
      organizationId: string;
      organizationName: string;
    };
    expect(meBearerB.organizationId).toBe(seed.orgB.id);
    expect(meBearerB.organizationId).not.toBe(seed.orgA.id);
  });

  it('blocks public sign-up and direct organization mutations and enforces fail-closed production config', async () => {
    const signUpRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        name: 'Intruso',
        email: 'intruso@example.com',
        password: 'Password1234!',
      }),
    });
    expect(signUpRes.status).toBe(403);
    expect(signUpRes.headers.get('content-type')).toContain('application/problem+json');

    const createOrgRes = await fetch(`${baseUrl}/api/auth/organization/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({ name: 'Org No Autorizada', slug: 'org-no-autorizada' }),
    });
    expect(createOrgRes.status).toBe(403);

    expect(() => resolveBetterAuthSecret({ NODE_ENV: 'production' })).toThrow(/BETTER_AUTH_SECRET/);
    expect(() =>
      resolveBetterAuthSecret({ NODE_ENV: 'production', BETTER_AUTH_SECRET: 'short' }),
    ).toThrow(/BETTER_AUTH_SECRET/);
    expect(
      resolveBetterAuthSecret({
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a-very-secure-production-secret-at-least-32-chars',
      }),
    ).toBe('a-very-secure-production-secret-at-least-32-chars');

    expect(
      resolveTrustedOrigins({
        NODE_ENV: 'production',
        WEB_URL: 'https://app.elsol.pe',
        BETTER_AUTH_URL: 'https://api.elsol.pe',
      }),
    ).toEqual(['https://app.elsol.pe', 'https://api.elsol.pe']);

    expect(() => resolveDatabaseUrl({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
  });

  it('enforces composite tenant FKs in PostgreSQL 18 even under BYPASSRLS', async () => {
    const expectedUniqueNames = [
      'accounts_org_id_unique',
      'counterparties_org_id_unique',
      'sales_org_id_unique',
      'purchases_org_id_unique',
      'payments_org_id_unique',
      'payment_obligations_org_id_unique',
      'payment_receipts_org_id_unique',
      'cash_sessions_org_id_unique',
      'cash_adjustments_org_id_unique',
    ];
    const expectedCompositeFks = [
      'sales_org_counterparty_fk',
      'purchases_org_supplier_fk',
      'cash_sessions_org_account_fk',
      'cash_adjustments_org_session_fk',
      'payment_obligations_org_sale_fk',
      'payment_obligations_org_purchase_fk',
      'payment_receipts_org_sale_fk',
      'payment_receipts_org_purchase_fk',
      'payment_receipts_org_counterparty_fk',
      'payments_org_sale_fk',
      'payments_org_purchase_fk',
      'payments_org_counterparty_fk',
      'payments_org_receipt_fk',
      'payments_org_account_fk',
      'payment_allocations_org_payment_fk',
      'payment_allocations_org_obligation_fk',
      'ledger_entries_org_account_fk',
      'ledger_entries_org_source_payment_fk',
      'ledger_entries_org_source_cash_session_fk',
      'ledger_entries_org_source_adjustment_fk',
    ];
    const removedSimpleFks = [
      'sales_counterparty_id_counterparties_id_fk',
      'purchases_supplier_id_counterparties_id_fk',
      'cash_sessions_account_id_accounts_id_fk',
      'cash_adjustments_cash_session_id_cash_sessions_id_fk',
      'payment_obligations_sale_id_sales_id_fk',
      'payment_obligations_purchase_id_purchases_id_fk',
      'payment_receipts_sale_id_sales_id_fk',
      'payment_receipts_purchase_id_purchases_id_fk',
      'payment_receipts_counterparty_id_counterparties_id_fk',
      'payments_sale_id_sales_id_fk',
      'payments_purchase_id_purchases_id_fk',
      'payments_counterparty_id_counterparties_id_fk',
      'payments_receipt_id_payment_receipts_id_fk',
      'payments_account_id_accounts_id_fk',
      'payment_allocations_payment_id_payments_id_fk',
      'payment_allocations_obligation_id_payment_obligations_id_fk',
      'ledger_entries_account_id_accounts_id_fk',
      'ledger_entries_source_payment_id_payments_id_fk',
      'ledger_entries_source_cash_session_id_cash_sessions_id_fk',
      'ledger_entries_source_adjustment_id_cash_adjustments_id_fk',
    ];

    const { pool } = createDb(adminUrl);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const uniqueRows = await client.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = 'public' AND c.contype = 'u' AND c.conname = ANY($1::text[])`,
        [expectedUniqueNames],
      );
      expect(uniqueRows.rows.map((row) => row.conname).sort()).toEqual(
        [...expectedUniqueNames].sort(),
      );

      const compositeFkRows = await client.query<{
        conname: string;
        key_len: number;
        confmatchtype: string;
      }>(
        `SELECT conname, array_length(conkey, 1) AS key_len, confmatchtype::text
         FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = 'public' AND c.contype = 'f' AND c.conname = ANY($1::text[])`,
        [expectedCompositeFks],
      );
      expect(compositeFkRows.rows.map((row) => row.conname).sort()).toEqual(
        [...expectedCompositeFks].sort(),
      );
      for (const row of compositeFkRows.rows) {
        expect(row.key_len).toBe(2);
        expect(row.confmatchtype).toBe('s');
      }

      const oldFkRows = await client.query<{ conname: string }>(
        `SELECT conname FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE n.nspname = 'public' AND c.contype = 'f' AND c.conname = ANY($1::text[])`,
        [removedSimpleFks],
      );
      expect(oldFkRows.rows).toHaveLength(0);

      const orgAFixtures = await createOrgFixtures(client, {
        orgId: seed.orgA.id,
        userId: seed.users.adminA.id,
        tag: 'fktest-a',
      });
      const orgBFixtures = await createOrgFixtures(client, {
        orgId: seed.orgB.id,
        userId: seed.users.adminB.id,
        tag: 'fktest-b',
      });

      const orgA = seed.orgA.id;
      const userA = seed.users.adminA.id;

      await expectCrossTenantFkError(client, {
        constraint: 'sales_org_counterparty_fk',
        sql: `INSERT INTO sales (id, organization_id, internal_number, voucher_type, issue_date, counterparty_id, currency, subtotal, igv_amount, total, status, created_by)
              VALUES ($1, $2, 990101, '03', '2026-12-01', $3, 'PEN', 100.00, 18.00, 118.00, 'confirmed', $4)`,
        params: [randomUUID(), orgA, orgBFixtures.counterpartyId, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'purchases_org_supplier_fk',
        sql: `INSERT INTO purchases (id, organization_id, internal_number, supplier_id, voucher_type, series, correlativo, issue_date, currency, subtotal, igv_amount, total, status, created_by)
              VALUES ($1, $2, 990101, $3, '01', 'F999', 101, '2026-12-01', 'PEN', 100.00, 18.00, 118.00, 'confirmed', $4)`,
        params: [randomUUID(), orgA, orgBFixtures.counterpartyId, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'cash_sessions_org_account_fk',
        sql: `INSERT INTO cash_sessions (id, organization_id, account_id, status, opened_at, opened_by, opening_amount, closed_at, closed_by, expected_amount, counted_amount, difference_amount)
              VALUES ($1, $2, $3, 'closed', NOW(), $4, 100.00, NOW(), $4, 100.00, 100.00, 0.00)`,
        params: [randomUUID(), orgA, orgBFixtures.accountId, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'cash_adjustments_org_session_fk',
        sql: `INSERT INTO cash_adjustments (id, organization_id, cash_session_id, direction, amount, reason, approved_by, created_by)
              VALUES ($1, $2, $3, 'in', 10.00, 'cross-tenant test', $4, $4)`,
        params: [randomUUID(), orgA, orgBFixtures.cashSessionId, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payment_obligations_org_sale_fk',
        sql: `INSERT INTO payment_obligations (id, organization_id, kind, sale_id, due_date, expected_amount, created_by)
              VALUES ($1, $2, 'receivable', $3, '2026-12-10', 118.00, $4)`,
        params: [randomUUID(), orgA, orgBFixtures.saleId, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payment_obligations_org_purchase_fk',
        sql: `INSERT INTO payment_obligations (id, organization_id, kind, purchase_id, due_date, expected_amount, created_by)
              VALUES ($1, $2, 'payable', $3, '2026-12-10', 118.00, $4)`,
        params: [randomUUID(), orgA, orgBFixtures.purchaseId, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payment_receipts_org_sale_fk',
        sql: `INSERT INTO payment_receipts (id, organization_id, receipt_number, sequence_number, direction, sale_id, payment_date, currency, total_amount, status, snapshot_json, idempotency_key, created_by)
              VALUES ($1, $2, 'RP-990101', 990101, 'in', $3, '2026-12-01', 'PEN', 118.00, 'issued', '{}'::jsonb, $4, $5)`,
        params: [randomUUID(), orgA, orgBFixtures.saleId, `idem-${randomUUID()}`, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payment_receipts_org_purchase_fk',
        sql: `INSERT INTO payment_receipts (id, organization_id, receipt_number, sequence_number, direction, purchase_id, payment_date, currency, total_amount, status, snapshot_json, idempotency_key, created_by)
              VALUES ($1, $2, 'RP-990102', 990102, 'out', $3, '2026-12-01', 'PEN', 118.00, 'issued', '{}'::jsonb, $4, $5)`,
        params: [randomUUID(), orgA, orgBFixtures.purchaseId, `idem-${randomUUID()}`, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payment_receipts_org_counterparty_fk',
        sql: `INSERT INTO payment_receipts (id, organization_id, receipt_number, sequence_number, direction, counterparty_id, payment_date, currency, total_amount, status, snapshot_json, idempotency_key, created_by)
              VALUES ($1, $2, 'RP-990103', 990103, 'in', $3, '2026-12-01', 'PEN', 118.00, 'issued', '{}'::jsonb, $4, $5)`,
        params: [randomUUID(), orgA, orgBFixtures.counterpartyId, `idem-${randomUUID()}`, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payments_org_sale_fk',
        sql: `INSERT INTO payments (id, organization_id, direction, kind, sale_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
              VALUES ($1, $2, 'in', 'sale', $3, $4, '001', 118.00, 'PEN', '2026-12-01', 'settled', $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgBFixtures.saleId,
          orgAFixtures.accountId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payments_org_purchase_fk',
        sql: `INSERT INTO payments (id, organization_id, direction, kind, purchase_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
              VALUES ($1, $2, 'out', 'purchase', $3, $4, '001', 118.00, 'PEN', '2026-12-01', 'settled', $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgBFixtures.purchaseId,
          orgAFixtures.accountId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payments_org_counterparty_fk',
        sql: `INSERT INTO payments (id, organization_id, direction, kind, counterparty_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
              VALUES ($1, $2, 'in', 'sale', $3, $4, '001', 118.00, 'PEN', '2026-12-01', 'settled', $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgBFixtures.counterpartyId,
          orgAFixtures.accountId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payments_org_receipt_fk',
        sql: `INSERT INTO payments (id, organization_id, direction, kind, sale_id, receipt_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
              VALUES ($1, $2, 'in', 'sale', $3, $4, $5, '001', 118.00, 'PEN', '2026-12-01', 'settled', $6, $7)`,
        params: [
          randomUUID(),
          orgA,
          orgAFixtures.saleId,
          orgBFixtures.receiptId,
          orgAFixtures.accountId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'payments_org_account_fk',
        sql: `INSERT INTO payments (id, organization_id, direction, kind, sale_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
              VALUES ($1, $2, 'in', 'sale', $3, $4, '001', 118.00, 'PEN', '2026-12-01', 'settled', $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgAFixtures.saleId,
          orgBFixtures.accountId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      // payment_allocations also runs trg_payment_allocations_invariants BEFORE INSERT
      await expectCrossTenantTriggerError(client, {
        sql: `INSERT INTO payment_allocations (id, organization_id, payment_id, obligation_id, allocated_amount)
              VALUES ($1, $2, $3, $4, 118.00)`,
        params: [randomUUID(), orgA, orgBFixtures.paymentId, orgAFixtures.obligationId],
      });

      await expectCrossTenantTriggerError(client, {
        sql: `INSERT INTO payment_allocations (id, organization_id, payment_id, obligation_id, allocated_amount)
              VALUES ($1, $2, $3, $4, 118.00)`,
        params: [randomUUID(), orgA, orgAFixtures.paymentId, orgBFixtures.obligationId],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'ledger_entries_org_account_fk',
        sql: `INSERT INTO ledger_entries (id, organization_id, account_id, direction, amount, currency, occurred_at, business_date, source_type, idempotency_key, created_by)
              VALUES ($1, $2, $3, 'in', 10.00, 'PEN', NOW(), '2026-12-01', 'manual', $4, $5)`,
        params: [randomUUID(), orgA, orgBFixtures.accountId, `idem-${randomUUID()}`, userA],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'ledger_entries_org_source_payment_fk',
        sql: `INSERT INTO ledger_entries (id, organization_id, account_id, direction, amount, currency, occurred_at, business_date, source_type, source_payment_id, idempotency_key, created_by)
              VALUES ($1, $2, $3, 'in', 10.00, 'PEN', NOW(), '2026-12-01', 'payment', $4, $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgAFixtures.accountId,
          orgBFixtures.paymentId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'ledger_entries_org_source_cash_session_fk',
        sql: `INSERT INTO ledger_entries (id, organization_id, account_id, direction, amount, currency, occurred_at, business_date, source_type, source_cash_session_id, idempotency_key, created_by)
              VALUES ($1, $2, $3, 'in', 10.00, 'PEN', NOW(), '2026-12-01', 'cash_session', $4, $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgAFixtures.accountId,
          orgBFixtures.cashSessionId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      await expectCrossTenantFkError(client, {
        constraint: 'ledger_entries_org_source_adjustment_fk',
        sql: `INSERT INTO ledger_entries (id, organization_id, account_id, direction, amount, currency, occurred_at, business_date, source_type, source_adjustment_id, idempotency_key, created_by)
              VALUES ($1, $2, $3, 'in', 10.00, 'PEN', NOW(), '2026-12-01', 'adjustment', $4, $5, $6)`,
        params: [
          randomUUID(),
          orgA,
          orgAFixtures.accountId,
          orgBFixtures.cashAdjustmentId,
          `idem-${randomUUID()}`,
          userA,
        ],
      });

      // MATCH SIMPLE allows NULL optional composite FK columns
      await client.query(
        `INSERT INTO sales (id, organization_id, internal_number, voucher_type, issue_date, counterparty_id, currency, subtotal, igv_amount, total, status, created_by)
         VALUES ($1, $2, 990199, '03', '2026-12-01', NULL, 'PEN', 0.00, 0.00, 0.00, 'voided', $3)`,
        [randomUUID(), orgA, userA],
      );

      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, account_id, direction, amount, currency, occurred_at, business_date, source_type, idempotency_key, created_by)
         VALUES ($1, $2, $3, 'in', 10.00, 'PEN', NOW(), '2026-12-01', 'manual', $4, $5)`,
        [randomUUID(), orgA, orgAFixtures.accountId, `idem-${randomUUID()}`, userA],
      );

      await client.query(
        `INSERT INTO payment_receipts (id, organization_id, receipt_number, sequence_number, direction, sale_id, purchase_id, counterparty_id, payment_date, currency, total_amount, status, snapshot_json, idempotency_key, created_by)
         VALUES ($1, $2, 'RP-990199', 990199, 'in', NULL, NULL, $3, '2026-12-01', 'PEN', 118.00, 'issued', '{}'::jsonb, $4, $5)`,
        [randomUUID(), orgA, orgAFixtures.counterpartyId, `idem-${randomUUID()}`, userA],
      );

      await client.query(
        `INSERT INTO payments (id, organization_id, direction, kind, sale_id, purchase_id, counterparty_id, receipt_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
         VALUES ($1, $2, 'in', 'sale', NULL, NULL, $3, NULL, $4, '001', 118.00, 'PEN', '2026-12-01', 'settled', $5, $6)`,
        [
          randomUUID(),
          orgA,
          orgAFixtures.counterpartyId,
          orgAFixtures.accountId,
          `idem-${randomUUID()}`,
          userA,
        ],
      );
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await pool.end();
    }
  });
});

interface OrgFixtures {
  accountId: string;
  counterpartyId: string;
  saleId: string;
  purchaseId: string;
  cashSessionId: string;
  cashAdjustmentId: string;
  obligationId: string;
  receiptId: string;
  paymentId: string;
}

async function createOrgFixtures(
  client: PoolClient,
  input: { orgId: string; userId: string; tag: string },
): Promise<OrgFixtures> {
  const accountId = randomUUID();
  const counterpartyId = randomUUID();
  const saleId = randomUUID();
  const purchaseId = randomUUID();
  const cashSessionId = randomUUID();
  const cashAdjustmentId = randomUUID();
  const obligationId = randomUUID();
  const receiptId = randomUUID();
  const paymentId = randomUUID();

  await client.query(
    `INSERT INTO accounts (id, organization_id, kind, name, currency, opening_balance, created_by)
     VALUES ($1, $2, 'cash_box', $3, 'PEN', 0.00, $4)`,
    [accountId, input.orgId, `Caja ${input.tag}`, input.userId],
  );
  await client.query(
    `INSERT INTO counterparties (id, organization_id, is_customer, is_supplier, document_type, document_number, legal_name, created_by)
     VALUES ($1, $2, true, true, '6', $3, $4, $5)`,
    [
      counterpartyId,
      input.orgId,
      input.tag === 'fktest-a' ? '20999999001' : '20999999002',
      `Contraparte ${input.tag}`,
      input.userId,
    ],
  );
  await client.query(
    `INSERT INTO sales (id, organization_id, internal_number, voucher_type, issue_date, counterparty_id, currency, subtotal, igv_amount, total, status, created_by)
     VALUES ($1, $2, 990001, '03', '2026-12-01', $3, 'PEN', 100.00, 18.00, 118.00, 'confirmed', $4)`,
    [saleId, input.orgId, counterpartyId, input.userId],
  );
  await client.query(
    `INSERT INTO purchases (id, organization_id, internal_number, supplier_id, voucher_type, series, correlativo, issue_date, currency, subtotal, igv_amount, total, status, created_by)
     VALUES ($1, $2, 990001, $3, '01', 'F999', 1, '2026-12-01', 'PEN', 100.00, 18.00, 118.00, 'confirmed', $4)`,
    [purchaseId, input.orgId, counterpartyId, input.userId],
  );
  await client.query(
    `INSERT INTO cash_sessions (id, organization_id, account_id, status, opened_at, opened_by, opening_amount, closed_at, closed_by, expected_amount, counted_amount, difference_amount)
     VALUES ($1, $2, $3, 'closed', NOW(), $4, 100.00, NOW(), $4, 100.00, 100.00, 0.00)`,
    [cashSessionId, input.orgId, accountId, input.userId],
  );
  await client.query(
    `INSERT INTO cash_adjustments (id, organization_id, cash_session_id, direction, amount, reason, approved_by, created_by)
     VALUES ($1, $2, $3, 'in', 10.00, 'fixture', $4, $4)`,
    [cashAdjustmentId, input.orgId, cashSessionId, input.userId],
  );
  await client.query(
    `INSERT INTO payment_obligations (id, organization_id, kind, sale_id, due_date, expected_amount, created_by)
     VALUES ($1, $2, 'receivable', $3, '2026-12-10', 118.00, $4)`,
    [obligationId, input.orgId, saleId, input.userId],
  );
  await client.query(
    `INSERT INTO payment_receipts (id, organization_id, receipt_number, sequence_number, direction, sale_id, payment_date, currency, total_amount, status, snapshot_json, idempotency_key, created_by)
     VALUES ($1, $2, 'RP-990001', 990001, 'in', $3, '2026-12-01', 'PEN', 118.00, 'issued', '{}'::jsonb, $4, $5)`,
    [receiptId, input.orgId, saleId, `idem-${input.tag}-rcpt`, input.userId],
  );
  await client.query(
    `INSERT INTO payments (id, organization_id, direction, kind, sale_id, receipt_id, account_id, method, amount, currency, payment_date, status, idempotency_key, created_by)
     VALUES ($1, $2, 'in', 'sale', $3, $4, $5, '001', 118.00, 'PEN', '2026-12-01', 'settled', $6, $7)`,
    [paymentId, input.orgId, saleId, receiptId, accountId, `idem-${input.tag}-pay`, input.userId],
  );

  return {
    accountId,
    counterpartyId,
    saleId,
    purchaseId,
    cashSessionId,
    cashAdjustmentId,
    obligationId,
    receiptId,
    paymentId,
  };
}

async function expectCrossTenantFkError(
  client: PoolClient,
  input: { constraint: string; sql: string; params: unknown[] },
): Promise<void> {
  await client.query('SAVEPOINT fk_check');
  try {
    await expect(client.query(input.sql, input.params)).rejects.toMatchObject({
      code: '23503',
      constraint: input.constraint,
    });
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT fk_check');
    await client.query('RELEASE SAVEPOINT fk_check');
  }
}

async function expectCrossTenantTriggerError(
  client: PoolClient,
  input: { sql: string; params: unknown[] },
): Promise<void> {
  await client.query('SAVEPOINT trigger_check');
  try {
    await expect(client.query(input.sql, input.params)).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(/organization_id mismatch/),
    });
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT trigger_check');
    await client.query('RELEASE SAVEPOINT trigger_check');
  }
}
