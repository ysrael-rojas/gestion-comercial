import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, ledgerEntries, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from '../../src/app.factory.js';

async function signInBearer(baseUrl: string, email: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
    },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  const token = res.headers.get('set-auth-token');
  expect(token).toBeTruthy();
  return token ?? '';
}

describe('Slice 02 integration: Cajas, bancos y ledger append-only', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
  let tokenCashierA: string;
  let tokenAccountantA: string;
  let tokenSellerA: string;
  let tokenAdminB: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:18')
      .withDatabase('gestion_comercial')
      .withUsername('postgres')
      .withPassword('postgres_test_password')
      .start();

    adminUrl = container.getConnectionUri();
    const host = container.getHost();
    const port = container.getMappedPort(5432);
    appUserUrl = `postgresql://app_user:app_dev_password@${host}:${port}/gestion_comercial`;

    const initSqlPath = resolve(import.meta.dirname, '../../../../infra/scripts/init-db.sql');
    const initSql = readFileSync(initSqlPath, 'utf8');

    const { pool: adminPool, db: adminDb } = createDb(adminUrl);
    try {
      await adminPool.query(initSql);
      const migrationsFolder = resolve(import.meta.dirname, '../../../../packages/db/drizzle');
      await migrate(adminDb, { migrationsFolder });
    } finally {
      await adminPool.end();
    }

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

    tokenAdminA = await signInBearer(baseUrl, seed.users.adminA.email, 'Admin1234!');
    tokenCashierA = await signInBearer(baseUrl, seed.users.cashierA.email, 'Cajero1234!');
    tokenAccountantA = await signInBearer(baseUrl, seed.users.accountantA.email, 'Contador1234!');
    tokenSellerA = await signInBearer(baseUrl, seed.users.sellerA.email, 'Vendedor1234!');
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('derives balances with Decimal precision, deduplicates Idempotency-Key, computes Lima business_date, and enforces RLS & CASL', async () => {
    // 1. Admin creates Caja principal (opening 200.00), BCP (20-digit CCI), and Yape
    const createCajaRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja principal',
        currency: 'PEN',
        openingBalance: '200.00',
      }),
    });
    expect(createCajaRes.status).toBe(201);
    const caja = (await createCajaRes.json()) as { id: string; balance: string };
    expect(caja.balance).toBe('200.00');

    const badCciRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP Inválido',
        cci: '12345',
      }),
    });
    expect(badCciRes.status).toBe(400);

    const createBcpRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP Soles',
        bankName: 'BCP',
        cci: '002-191-001234567890-12',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createBcpRes.status).toBe(201);
    const bcp = (await createBcpRes.json()) as { id: string; cci: string };
    expect(bcp.cci).toBe('00219100123456789012');

    // Duplicate name in same org -> 409
    const dupAccountRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'cash_box', name: 'Caja principal' }),
    });
    expect(dupAccountRes.status).toBe(409);

    // 2. Missing Idempotency-Key -> 400
    const missingKeyRes = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: caja.id,
        direction: 'out',
        amount: '50.00',
        note: 'Compra de agua',
      }),
    });
    expect(missingKeyRes.status).toBe(400);

    // 3. Movement at 23:40 Lima (04:40 UTC next day) -> business_date is Lima local date!
    const limaNightPayload = {
      accountId: caja.id,
      direction: 'out',
      amount: '50.00',
      occurredAt: '2026-04-19T04:40:00.000Z',
      note: 'Compra de agua',
    };
    const firstPostRes = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-agua-001',
      },
      body: JSON.stringify(limaNightPayload),
    });
    expect(firstPostRes.status).toBe(201);
    const firstEntry = (await firstPostRes.json()) as {
      id: string;
      businessDate: string;
      sourceType: string;
      createdByName: string;
    };
    expect(firstEntry.businessDate).toBe('2026-04-18');
    expect(firstEntry.sourceType).toBe('manual');
    expect(firstEntry.createdByName).toBe('Carlos Mendoza');

    // Retry with SAME Idempotency-Key returns same entry without duplicating
    const retryRes = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-agua-001',
      },
      body: JSON.stringify(limaNightPayload),
    });
    expect(retryRes.status).toBe(201);
    const retriedEntry = (await retryRes.json()) as { id: string };
    expect(retriedEntry.id).toBe(firstEntry.id);

    // Same Idempotency-Key with DIFFERENT payload -> 409
    const mismatchRes = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-agua-001',
      },
      body: JSON.stringify({
        accountId: caja.id,
        direction: 'out',
        amount: '60.00',
      }),
    });
    expect(mismatchRes.status).toBe(409);

    // Add 0.10 and 0.20 inputs to test exact decimal sum (200 - 50 + 0.10 + 0.20 = 150.30)
    await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-dec-1',
      },
      body: JSON.stringify({ accountId: caja.id, direction: 'in', amount: '0.10' }),
    });
    await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-dec-2',
      },
      body: JSON.stringify({ accountId: caja.id, direction: 'in', amount: '0.20' }),
    });

    const accountsAfterRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(accountsAfterRes.status).toBe(200);
    const accountsAfter = (await accountsAfterRes.json()) as {
      items: Array<{ id: string; balance: string }>;
      asOf: string;
    };
    expect(accountsAfter.asOf).toBeTruthy();
    expect(accountsAfter.items.find((a) => a.id === caja.id)?.balance).toBe('150.30');

    // 4. CASL roles check
    // Cashier sees ONLY cash_box, cannot create accounts, cannot post to bank
    const cashierAccountsRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers: { Authorization: `Bearer ${tokenCashierA}` },
    });
    expect(cashierAccountsRes.status).toBe(200);
    const cashierAccounts = (await cashierAccountsRes.json()) as {
      items: Array<{ kind: string }>;
    };
    expect(cashierAccounts.items).toHaveLength(1);
    expect(cashierAccounts.items[0]?.kind).toBe('cash_box');

    const cashierCreateAccount = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'cash_box', name: 'Otra caja' }),
    });
    expect(cashierCreateAccount.status).toBe(403);

    const cashierPostToBank = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-cashier-bank',
      },
      body: JSON.stringify({ accountId: bcp.id, direction: 'in', amount: '10.00' }),
    });
    expect(cashierPostToBank.status).toBe(403);

    const cashierPostToCaja = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-cashier-caja',
      },
      body: JSON.stringify({
        accountId: caja.id,
        direction: 'in',
        amount: '10.00',
        note: 'Sencillo en caja',
      }),
    });
    expect(cashierPostToCaja.status).toBe(201);

    // Accountant: read-only
    const accountantAccountsRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantAccountsRes.status).toBe(200);
    expect(((await accountantAccountsRes.json()) as { items: unknown[] }).items).toHaveLength(2);

    const accountantWriteLedger = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'idem-acct',
      },
      body: JSON.stringify({ accountId: caja.id, direction: 'in', amount: '5.00' }),
    });
    expect(accountantWriteLedger.status).toBe(403);

    // Seller: blocked
    for (const path of ['/api/v1/accounts', '/api/v1/ledger/entries']) {
      const sellerRes = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${tokenSellerA}` },
      });
      expect(sellerRes.status).toBe(403);
    }

    // 5. Org B RLS isolation
    const orgBAccounts = (await (
      await fetch(`${baseUrl}/api/v1/accounts`, {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      })
    ).json()) as { items: unknown[] };
    expect(orgBAccounts.items).toHaveLength(0);

    const orgBEntries = (await (
      await fetch(`${baseUrl}/api/v1/ledger/entries`, {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      })
    ).json()) as { items: unknown[] };
    expect(orgBEntries.items).toHaveLength(0);

    const crossTenantPatch = await fetch(`${baseUrl}/api/v1/accounts/${caja.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'Hack' }),
    });
    expect(crossTenantPatch.status).toBe(404);

    // 6. DB-level append-only immutability on ledger_entries (app_user + superuser trigger)
    const { pool, db } = createDb(appUserUrl);
    try {
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(ledgerEntries);
        }),
      ).rejects.toThrow();
    } finally {
      await pool.end();
    }

    const { pool: adminPool } = createDb(adminUrl);
    try {
      await expect(
        adminPool.query(`UPDATE ledger_entries SET amount = '999.00' WHERE organization_id = $1`, [
          seed.orgA.id,
        ]),
      ).rejects.toThrow();
      await expect(
        adminPool.query(`DELETE FROM ledger_entries WHERE organization_id = $1`, [seed.orgA.id]),
      ).rejects.toThrow();
    } finally {
      await adminPool.end();
    }
  });
});
