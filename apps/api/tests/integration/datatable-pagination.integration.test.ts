import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import { addDaysIsoDate, businessDate, computeRucCheckDigit } from '@gestion-comercial/domain';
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

function makeValidRuc(baseTenDigits: string): string {
  return `${baseTenDigits}${computeRucCheckDigit(baseTenDigits)}`;
}

async function apiJson<T>(
  baseUrl: string,
  path: string,
  token: string,
  init?: RequestInit,
): Promise<{ status: number; body: T }> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

describe('DataTable server-side pagination, sorting, totalCount, openOnly & RLS', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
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
      throw new Error('Failed to bind test HTTP server');
    }
    baseUrl = `http://127.0.0.1:${serverAddress.port}`;

    tokenAdminA = await signInBearer(baseUrl, seed.users.adminA.email, 'Admin1234!');
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('paginates, sorts, counts accurately, filters openOnly obligations, keeps cursor compatibility, and enforces RLS', async () => {
    // 1. Setup Org A accounts, series, counterparties
    const cashAcc = await apiJson<{ id: string }>(baseUrl, '/api/v1/accounts', tokenAdminA, {
      method: 'POST',
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Paginación',
        currency: 'PEN',
        openingBalance: '500.00',
      }),
    });
    expect(cashAcc.status).toBe(201);

    const seriesRes = await apiJson<{ id: string }>(
      baseUrl,
      '/api/v1/config/voucher-series',
      tokenAdminA,
      {
        method: 'POST',
        body: JSON.stringify({
          voucherType: '03',
          series: 'B090',
          numberingMode: 'auto',
          isDefault: true,
        }),
      },
    );
    expect(seriesRes.status).toBe(201);

    // Create 3 customers in Org A and 1 in Org B
    const customerIds: string[] = [];
    for (const [idx, name] of ['Zeta Cliente', 'Alfa Cliente', 'Medio Cliente'].entries()) {
      const res = await apiJson<{ id: string }>(baseUrl, '/api/v1/counterparties', tokenAdminA, {
        method: 'POST',
        body: JSON.stringify({
          isCustomer: true,
          isSupplier: false,
          documentType: '1',
          documentNumber: `4000000${idx + 1}`,
          legalName: name,
        }),
      });
      expect(res.status).toBe(201);
      customerIds.push(res.body.id);
    }

    const supplierRes = await apiJson<{ id: string }>(
      baseUrl,
      '/api/v1/counterparties',
      tokenAdminA,
      {
        method: 'POST',
        body: JSON.stringify({
          isCustomer: false,
          isSupplier: true,
          documentType: '6',
          documentNumber: makeValidRuc('2011122233'),
          legalName: 'Proveedor Paginado SAC',
        }),
      },
    );
    expect(supplierRes.status).toBe(201);

    // Create a customer in Org B to prove totalCount is tenant-isolated
    const orgBCustomer = await apiJson<{ id: string }>(
      baseUrl,
      '/api/v1/counterparties',
      tokenAdminB,
      {
        method: 'POST',
        body: JSON.stringify({
          isCustomer: true,
          isSupplier: false,
          documentType: '1',
          documentNumber: '49999999',
          legalName: 'Cliente Solo Org B',
        }),
      },
    );
    expect(orgBCustomer.status).toBe(201);

    // Test counterparties pagination + sorting + RLS totalCount
    const cpPage1 = await apiJson<{
      items: Array<{ legalName: string }>;
      totalCount: number;
      nextCursor: string | null;
    }>(
      baseUrl,
      '/api/v1/counterparties?role=customer&page=1&limit=2&sortBy=legalName&sortDir=asc',
      tokenAdminA,
    );
    expect(cpPage1.status).toBe(200);
    expect(cpPage1.body.totalCount).toBe(3); // excludes Org B!
    expect(cpPage1.body.items.map((i) => i.legalName)).toEqual(['Alfa Cliente', 'Medio Cliente']);
    expect(cpPage1.body.nextCursor).toBeTruthy();

    const cpPage2 = await apiJson<{
      items: Array<{ legalName: string }>;
      totalCount: number;
      nextCursor: string | null;
    }>(
      baseUrl,
      '/api/v1/counterparties?role=customer&page=2&limit=2&sortBy=legalName&sortDir=asc',
      tokenAdminA,
    );
    expect(cpPage2.status).toBe(200);
    expect(cpPage2.body.totalCount).toBe(3);
    expect(cpPage2.body.items.map((i) => i.legalName)).toEqual(['Zeta Cliente']);
    expect(cpPage2.body.nextCursor).toBeNull();

    // Backward-compatible cursor mode still works and returns totalCount
    const cpCursor = await apiJson<{
      items: Array<{ legalName: string }>;
      totalCount: number;
      nextCursor: string | null;
    }>(baseUrl, '/api/v1/counterparties?role=customer&limit=2', tokenAdminA);
    expect(cpCursor.status).toBe(200);
    expect(cpCursor.body.totalCount).toBe(3);
    expect(cpCursor.body.items.length).toBe(2);

    // 2. Create 3 sales with distinct totals & credit conditions
    const today = businessDate();
    const saleAmounts = ['100.00', '350.00', '200.00'];
    const saleIds: string[] = [];
    for (let i = 0; i < saleAmounts.length; i += 1) {
      const res = await apiJson<{ id: string }>(baseUrl, '/api/v1/sales', tokenAdminA, {
        method: 'POST',
        body: JSON.stringify({
          voucherType: '03',
          voucherSeriesId: seriesRes.body.id,
          counterpartyId: customerIds[i],
          amount: saleAmounts[i],
          includesIgv: true,
          paymentCondition: 'credit',
          creditDueDate: addDaysIsoDate(today, i + 1),
        }),
      });
      expect(res.status).toBe(201);
      saleIds.push(res.body.id);
    }

    const salesSortedDesc = await apiJson<{
      items: Array<{ total: string }>;
      totalCount: number;
    }>(baseUrl, '/api/v1/sales?page=1&limit=2&sortBy=total&sortDir=desc', tokenAdminA);
    expect(salesSortedDesc.status).toBe(200);
    expect(salesSortedDesc.body.totalCount).toBe(3);
    expect(salesSortedDesc.body.items.map((s) => s.total)).toEqual(['350.00', '200.00']);

    const salesPage2 = await apiJson<{
      items: Array<{ total: string }>;
      totalCount: number;
    }>(baseUrl, '/api/v1/sales?page=2&limit=2&sortBy=total&sortDir=desc', tokenAdminA);
    expect(salesPage2.status).toBe(200);
    expect(salesPage2.body.totalCount).toBe(3);
    expect(salesPage2.body.items.map((s) => s.total)).toEqual(['100.00']);

    // Cursor pagination with non-default sort (sortBy=total&sortDir=asc)
    const salesCursor1 = await apiJson<{
      items: Array<{ id: string; total: string }>;
      nextCursor: string | null;
      totalCount: number;
    }>(baseUrl, '/api/v1/sales?limit=2&sortBy=total&sortDir=asc', tokenAdminA);
    expect(salesCursor1.status).toBe(200);
    expect(salesCursor1.body.totalCount).toBe(3);
    expect(salesCursor1.body.items.map((s) => s.total)).toEqual(['100.00', '200.00']);
    expect(salesCursor1.body.nextCursor).toBeTruthy();

    const salesCursor2 = await apiJson<{
      items: Array<{ id: string; total: string }>;
      nextCursor: string | null;
      totalCount: number;
    }>(
      baseUrl,
      `/api/v1/sales?limit=2&sortBy=total&sortDir=asc&cursor=${encodeURIComponent(salesCursor1.body.nextCursor ?? '')}`,
      tokenAdminA,
    );
    expect(salesCursor2.status).toBe(200);
    expect(salesCursor2.body.items.map((s) => s.total)).toEqual(['350.00']);
    expect(salesCursor2.body.nextCursor).toBeNull();

    // 3. Create 3 purchases & verify pagination/sort
    for (const [idx, amt] of ['50.00', '220.00', '120.00'].entries()) {
      const res = await apiJson<{ id: string }>(baseUrl, '/api/v1/purchases', tokenAdminA, {
        method: 'POST',
        body: JSON.stringify({
          voucherType: '01',
          series: 'F090',
          correlativo: idx + 1,
          supplierId: supplierRes.body.id,
          amount: amt,
          includesIgv: true,
          paymentCondition: 'credit',
          creditDueDate: addDaysIsoDate(today, idx + 1),
        }),
      });
      expect(res.status).toBe(201);
    }

    const purchasesSortedAsc = await apiJson<{
      items: Array<{ total: string }>;
      totalCount: number;
    }>(baseUrl, '/api/v1/purchases?page=1&limit=2&sortBy=total&sortDir=asc', tokenAdminA);
    expect(purchasesSortedAsc.status).toBe(200);
    expect(purchasesSortedAsc.body.totalCount).toBe(3);
    expect(purchasesSortedAsc.body.items.map((p) => p.total)).toEqual(['50.00', '120.00']);

    // 4. Settle 1 receivable obligation and verify openOnly=true excludes it from totalCount
    const oblAll = await apiJson<{
      items: Array<{ id: string; remainingAmount: string }>;
      totalCount: number;
    }>(
      baseUrl,
      '/api/v1/obligations?kind=receivable&page=1&limit=10&sortBy=remainingAmount&sortDir=asc',
      tokenAdminA,
    );
    expect(oblAll.status).toBe(200);
    expect(oblAll.body.totalCount).toBe(3);
    expect(oblAll.body.items.map((o) => o.remainingAmount)).toEqual(['100.00', '200.00', '350.00']);

    const firstObligation = oblAll.body.items[0];
    expect(firstObligation).toBeDefined();
    const payOblRes = await apiJson(
      baseUrl,
      `/api/v1/obligations/${firstObligation?.id}/payments`,
      tokenAdminA,
      {
        method: 'POST',
        headers: { 'Idempotency-Key': 'dt-pay-obl-1' },
        body: JSON.stringify({
          parts: [
            {
              method: '008',
              amount: '100.00',
              accountId: cashAcc.body.id,
            },
          ],
        }),
      },
    );
    expect(payOblRes.status).toBe(201);

    const oblOpen = await apiJson<{
      items: Array<{ id: string; remainingAmount: string }>;
      totalCount: number;
    }>(baseUrl, '/api/v1/obligations?kind=receivable&openOnly=true&page=1&limit=10', tokenAdminA);
    expect(oblOpen.status).toBe(200);
    expect(oblOpen.body.totalCount).toBe(2);

    // 5. Ledger entries pagination & totalCount
    const ledgerRes = await apiJson<{
      items: Array<{ id: string }>;
      totalCount: number;
    }>(baseUrl, '/api/v1/ledger/entries?page=1&limit=1&sortBy=amount&sortDir=desc', tokenAdminA);
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.totalCount).toBeGreaterThanOrEqual(1);
    expect(ledgerRes.body.items.length).toBe(1);

    // 6. Cash sessions pagination & totalCount
    const openCashRes = await apiJson(baseUrl, '/api/v1/cash-sessions/open', tokenAdminA, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'dt-cash-open-1' },
      body: JSON.stringify({
        accountId: cashAcc.body.id,
        openingAmount: '50.00',
      }),
    });
    expect(openCashRes.status).toBe(201);

    const cashList = await apiJson<{
      items: Array<{ id: string }>;
      totalCount: number;
    }>(baseUrl, '/api/v1/cash-sessions?page=1&limit=10&sortBy=openedAt&sortDir=desc', tokenAdminA);
    expect(cashList.status).toBe(200);
    expect(cashList.body.totalCount).toBe(1);
    expect(cashList.body.items.length).toBe(1);

    // 7. Dashboard movements & config audit log return totalCount
    const dashMov = await apiJson<{ items: Array<{ id: string }>; totalCount: number }>(
      baseUrl,
      '/api/v1/dashboard/movements?page=1&limit=5',
      tokenAdminA,
    );
    expect(dashMov.status).toBe(200);
    expect(dashMov.body.totalCount).toBeGreaterThanOrEqual(1);

    const auditRes = await apiJson<{ items: Array<{ id: string }>; totalCount: number }>(
      baseUrl,
      '/api/v1/config/audit-log?page=1&limit=5',
      tokenAdminA,
    );
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.totalCount).toBeGreaterThanOrEqual(1);
  });
});
