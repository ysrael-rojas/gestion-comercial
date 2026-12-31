import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, paymentObligations, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import { businessDate, computeRucCheckDigit } from '@gestion-comercial/domain';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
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

function addDaysIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((part) => Number(part));
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

describe('Slice 08 integration: Resumen del día (5 tarjetas, null vs 0.00, feeds humanos, CASL, RLS)', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
  let tokenAccountantA: string;
  let tokenCashierA: string;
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
      throw new Error('Failed to bind test HTTP server');
    }
    baseUrl = `http://127.0.0.1:${serverAddress.port}`;

    tokenAdminA = await signInBearer(baseUrl, seed.users.adminA.email, 'Admin1234!');
    tokenAccountantA = await signInBearer(baseUrl, seed.users.accountantA.email, 'Contador1234!');
    tokenCashierA = await signInBearer(baseUrl, seed.users.cashierA.email, 'Cajero1234!');
    tokenSellerA = await signInBearer(baseUrl, seed.users.sellerA.email, 'Vendedor1234!');
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('distinguishes null (Sin registros) from 0.00, computes exact 5 cards + human feed, enforces CASL 403 & RLS across orgs', async () => {
    const today = businessDate(new Date());
    const yesterday = addDaysIsoDate(today, -1);
    const tomorrow = addDaysIsoDate(today, 1);

    // 1. Empty Org B returns nulls for unconfigured sections (Sin registros) vs 0.00
    const emptyRes = await fetch(`${baseUrl}/api/v1/dashboard/today`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(emptyRes.status).toBe(200);
    const emptyJson = (await emptyRes.json()) as {
      asOf: string;
      businessDate: string;
      cash: { hasCashBox: boolean; status: string; amountPen: string | null };
      banks: {
        hasAccounts: boolean;
        totalPen: string | null;
        totalUsd: string | null;
        accounts: unknown[];
      };
      receivables: {
        hasRecords: boolean;
        totalPen: string | null;
        pendingCount: number;
        overdueCount: number;
      };
      payables: {
        hasRecords: boolean;
        totalPen: string | null;
        pendingCount: number;
        dueTomorrowCount: number;
      };
      salesToday: { hasRecords: boolean; totalPen: string | null; count: number };
    };
    expect(emptyJson.businessDate).toBe(today);
    expect(Number.isNaN(new Date(emptyJson.asOf).getTime())).toBe(false);
    expect(emptyJson.cash.hasCashBox).toBe(false);
    expect(emptyJson.cash.status).toBe('no_cash_box');
    expect(emptyJson.cash.amountPen).toBeNull();
    expect(emptyJson.banks.hasAccounts).toBe(false);
    expect(emptyJson.banks.totalPen).toBeNull();
    expect(emptyJson.banks.totalUsd).toBeNull();
    expect(emptyJson.receivables.hasRecords).toBe(false);
    expect(emptyJson.receivables.totalPen).toBeNull();
    expect(emptyJson.payables.hasRecords).toBe(false);
    expect(emptyJson.payables.totalPen).toBeNull();
    expect(emptyJson.salesToday.hasRecords).toBe(false);
    expect(emptyJson.salesToday.totalPen).toBeNull();

    // 2. CASL RBAC: seller and cashier receive 403; accountant receives 200 (read-only)
    for (const deniedToken of [tokenSellerA, tokenCashierA]) {
      const deniedToday = await fetch(`${baseUrl}/api/v1/dashboard/today`, {
        headers: { Authorization: `Bearer ${deniedToken}` },
      });
      expect(deniedToday.status).toBe(403);

      const deniedMovements = await fetch(`${baseUrl}/api/v1/dashboard/movements`, {
        headers: { Authorization: `Bearer ${deniedToken}` },
      });
      expect(deniedMovements.status).toBe(403);
    }

    const accountantRes = await fetch(`${baseUrl}/api/v1/dashboard/today`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantRes.status).toBe(200);

    // 3. Setup Org A accounts: cash_box (200.00), bank PEN (1500.00), wallet PEN (350.00), bank USD (100.00)
    const createAccount = async (payload: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/api/v1/accounts`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as { id: string };
    };

    const cashAccA = await createAccount({
      kind: 'cash_box',
      name: 'Caja Mostrador',
      currency: 'PEN',
      openingBalance: '200.00',
    });
    await createAccount({
      kind: 'bank',
      name: 'BCP Soles',
      bankName: 'BCP',
      currency: 'PEN',
      openingBalance: '1500.00',
    });
    const yapeAccA = await createAccount({
      kind: 'wallet',
      name: 'Yape Tienda',
      currency: 'PEN',
      openingBalance: '350.00',
    });
    await createAccount({
      kind: 'bank',
      name: 'BBVA Dólares',
      bankName: 'BBVA',
      currency: 'USD',
      openingBalance: '100.00',
    });

    // Open cash session with S/ 200.00
    const openCashRes = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice08-open-cash-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: cashAccA.id,
        openingAmount: '200.00',
      }),
    });
    expect(openCashRes.status).toBe(201);
    const openCashJson = (await openCashRes.json()) as { id: string; openedAt: string };

    // Create customer & supplier in Org A
    const customerRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        documentType: '6',
        documentNumber: makeValidRuc('2051122334'),
        legalName: 'Distribuidora Pacífico SAC',
        tradeName: 'Pacífico SAC',
        isCustomer: true,
        isSupplier: false,
        paymentTermsDays: 15,
      }),
    });
    expect(customerRes.status).toBe(201);
    const customerA = (await customerRes.json()) as { id: string };

    const supplierRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        documentType: '6',
        documentNumber: makeValidRuc('2062233445'),
        legalName: 'Alimentos Andinos SRL',
        tradeName: 'Alimentos Andinos',
        isCustomer: false,
        isSupplier: true,
        paymentTermsDays: 1,
      }),
    });
    expect(supplierRes.status).toBe(201);
    const supplierA = (await supplierRes.json()) as { id: string };

    // Create default Boleta series B080
    const seriesRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B080',
        numberingMode: 'auto',
        validFrom: yesterday,
        isDefault: true,
      }),
    });
    expect(seriesRes.status).toBe(201);
    const boletaSeries = (await seriesRes.json()) as { id: string };

    // Create Sale #1 today (S/ 500.00), Sale #2 today (S/ 300.00 -> overdue receivable), Historical Sale yesterday (S/ 900.00, not today)
    const createSale = async (token: string, payload: Record<string, unknown>) => {
      const res = await fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(201);
      return (await res.json()) as { id: string };
    };

    const saleToday1 = await createSale(tokenSellerA, {
      origin: 'this_system',
      voucherType: '03',
      voucherSeriesId: boletaSeries.id,
      counterpartyId: customerA.id,
      amount: '500.00',
      includesIgv: true,
    });
    const saleToday2 = await createSale(tokenSellerA, {
      origin: 'this_system',
      voucherType: '03',
      voucherSeriesId: boletaSeries.id,
      counterpartyId: customerA.id,
      amount: '300.00',
      includesIgv: true,
    });
    await createSale(tokenAdminA, {
      origin: 'external',
      voucherType: '03',
      series: 'B079',
      correlativo: 12,
      issueDate: yesterday,
      counterpartyId: customerA.id,
      amount: '900.00',
      includesIgv: true,
      paymentCondition: 'credit',
      creditDueDate: addDaysIsoDate(today, 14),
      installmentCount: 1,
    });

    // Collect S/ 150.00 on saleToday1 via Yape (so Yape increases 350 -> 500, receivable decreases 500 -> 350)
    const collectRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Idempotency-Key': 'slice08-collect-1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        saleId: saleToday1.id,
        method: 'yape',
        accountId: yapeAccA.id,
        amount: '150.00',
        referenceNumber: 'YAPE-8801',
      }),
    });
    expect(collectRes.status).toBe(201);

    // Create Purchase #1 (S/ 240.00 credit due tomorrow -> pays S/ 40.00 out via Yape so Yape 500 -> 460, dueTomorrow=1)
    // and Purchase #2 (S/ 100.00 -> unpaid, adjusted to yesterday overdue=1)
    const purchase1Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'F011',
        correlativo: 1,
        amount: '240.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: tomorrow,
        installmentCount: 1,
      }),
    });
    expect(purchase1Res.status).toBe(201);
    const purchase1Json = (await purchase1Res.json()) as {
      purchase: { id: string };
    };

    const payPurchase1Res = await fetch(
      `${baseUrl}/api/v1/purchases/${purchase1Json.purchase.id}/pay`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Idempotency-Key': 'slice08-purchase-1-pay',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          method: 'yape',
          accountId: yapeAccA.id,
          amount: '40.00',
          referenceNumber: 'YAPE-OUT-1',
        }),
      },
    );
    expect(payPurchase1Res.status).toBe(201);

    const purchase2Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'F011',
        correlativo: 2,
        amount: '100.00',
        includesIgv: true,
        isCreditFiscal: true,
      }),
    });
    expect(purchase2Res.status).toBe(201);
    const purchase2Json = (await purchase2Res.json()) as {
      obligations: Array<{ id: string }>;
    };

    // Set saleToday2's receivable dueDate to yesterday (overdue), and purchase2's payable dueDate to yesterday (overdue),
    // and ensure purchase1's payable dueDate is tomorrow (dueTomorrow)
    const { pool, db } = createDb(appUserUrl);
    try {
      await withOrganization(db, seed.orgA.id, async (tx) => {
        await tx
          .update(paymentObligations)
          .set({ dueDate: yesterday })
          .where(eq(paymentObligations.saleId, saleToday2.id));
        const purchase2ObligationId = purchase2Json.obligations[0]?.id;
        if (purchase2ObligationId) {
          await tx
            .update(paymentObligations)
            .set({ dueDate: yesterday })
            .where(eq(paymentObligations.id, purchase2ObligationId));
        }
      });
    } finally {
      await pool.end();
    }

    // 4. Verify Org A 5-card math
    const todayRes = await fetch(`${baseUrl}/api/v1/dashboard/today`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(todayRes.status).toBe(200);
    const todayJson = (await todayRes.json()) as {
      businessDate: string;
      cash: {
        hasCashBox: boolean;
        status: string;
        sessionId: string;
        openedAt: string;
        amountPen: string;
      };
      banks: {
        hasAccounts: boolean;
        totalPen: string;
        totalUsd: string;
        accounts: Array<{ name: string; balance: string; currency: string }>;
      };
      receivables: {
        hasRecords: boolean;
        totalPen: string;
        pendingCount: number;
        overdueCount: number;
      };
      payables: {
        hasRecords: boolean;
        totalPen: string;
        pendingCount: number;
        overdueCount: number;
        dueTomorrowCount: number;
      };
      salesToday: { hasRecords: boolean; totalPen: string; count: number };
    };

    expect(todayJson.cash.hasCashBox).toBe(true);
    expect(todayJson.cash.status).toBe('open');
    expect(todayJson.cash.sessionId).toBe(openCashJson.id);
    expect(todayJson.cash.openedAt).toBe(openCashJson.openedAt);
    expect(todayJson.cash.amountPen).toBe('200.00');

    // Banks PEN: 1500.00 (BCP) + (350 + 150 - 40 = 460.00 Yape) = 1960.00; USD: 100.00
    expect(todayJson.banks.hasAccounts).toBe(true);
    expect(todayJson.banks.totalPen).toBe('1960.00');
    expect(todayJson.banks.totalUsd).toBe('100.00');
    expect(todayJson.banks.accounts).toHaveLength(3);

    // Receivables: (500 - 150 = 350) + 300 + 900 (yesterday sale also created pending receivable) = 1550.00, 3 pending, 1 overdue
    expect(todayJson.receivables.hasRecords).toBe(true);
    expect(todayJson.receivables.totalPen).toBe('1550.00');
    expect(todayJson.receivables.pendingCount).toBe(3);
    expect(todayJson.receivables.overdueCount).toBe(1);

    // Payables: (240 - 40 = 200 due tomorrow) + 100 (overdue) = 300.00, 2 pending, 1 overdue, 1 dueTomorrow
    expect(todayJson.payables.hasRecords).toBe(true);
    expect(todayJson.payables.totalPen).toBe('300.00');
    expect(todayJson.payables.pendingCount).toBe(2);
    expect(todayJson.payables.overdueCount).toBe(1);
    expect(todayJson.payables.dueTomorrowCount).toBe(1);

    // Sales today: 500.00 + 300.00 = 800.00 (yesterday's 900.00 excluded from salesToday!)
    expect(todayJson.salesToday.hasRecords).toBe(true);
    expect(todayJson.salesToday.totalPen).toBe('800.00');
    expect(todayJson.salesToday.count).toBe(2);

    // 5. Verify human movements feed (no UUIDs in visible fields, human method labels, cursor pagination)
    const feed1Res = await fetch(`${baseUrl}/api/v1/dashboard/movements?limit=1`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(feed1Res.status).toBe(200);
    const feed1 = (await feed1Res.json()) as {
      items: Array<{
        id: string;
        actorName: string;
        action: string;
        amount: string;
        accountName: string;
        methodLabel: string;
        summary: string;
        href: string;
      }>;
      nextCursor: string | null;
    };
    expect(feed1.items).toHaveLength(1);
    expect(feed1.nextCursor).toBeTruthy();

    const feed2Res = await fetch(
      `${baseUrl}/api/v1/dashboard/movements?limit=10&cursor=${encodeURIComponent(feed1.nextCursor ?? '')}`,
      {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      },
    );
    expect(feed2Res.status).toBe(200);
    const feed2 = (await feed2Res.json()) as typeof feed1;
    expect(feed2.items.length).toBeGreaterThanOrEqual(1);
    const allItems = [...feed1.items, ...feed2.items];
    expect(new Set(allItems.map((item) => item.id)).size).toBe(allItems.length);

    for (const item of allItems) {
      expect(UUID_REGEX.test(item.actorName)).toBe(false);
      expect(UUID_REGEX.test(item.accountName)).toBe(false);
      expect(UUID_REGEX.test(item.methodLabel)).toBe(false);
      expect(UUID_REGEX.test(item.summary)).toBe(false);
      expect(item.summary).not.toMatch(/^(01|03|07|08|12|001|003|005|006|007|008|009)\b/);
    }
    const sellerMeRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerMeRes.status).toBe(200);
    const sellerMe = (await sellerMeRes.json()) as { name: string };
    expect(
      allItems.some((item) => item.actorName === sellerMe.name && item.action === 'collected'),
    ).toBe(true);
    expect(
      allItems.some(
        (item) => item.action === 'paid_out' && item.summary.includes('Alimentos Andinos'),
      ),
    ).toBe(true);

    // 6. Verify Org B stays isolated (RLS) even after Org A has data
    const isolatedRes = await fetch(`${baseUrl}/api/v1/dashboard/today`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(isolatedRes.status).toBe(200);
    const isolatedJson = (await isolatedRes.json()) as typeof emptyJson;
    expect(isolatedJson.cash.amountPen).toBeNull();
    expect(isolatedJson.salesToday.count).toBe(0);

    const isolatedFeedRes = await fetch(`${baseUrl}/api/v1/dashboard/movements`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(isolatedFeedRes.status).toBe(200);
    const isolatedFeed = (await isolatedFeedRes.json()) as { items: unknown[] };
    expect(isolatedFeed.items).toHaveLength(0);
  });

  it('separates PEN and USD cash boxes in dashboard summary without mixing currencies', async () => {
    const usdBoxRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Caja Chica USD',
        kind: 'cash_box',
        currency: 'USD',
        openingBalance: '150.00',
      }),
    });
    expect(usdBoxRes.status).toBe(201);

    const penBoxRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Caja Chica PEN',
        kind: 'cash_box',
        currency: 'PEN',
        openingBalance: '400.00',
      }),
    });
    expect(penBoxRes.status).toBe(201);

    const summaryRes = await fetch(`${baseUrl}/api/v1/dashboard/today`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      cash: { amountPen: string | null; amountUsd: string | null };
    };
    expect(summary.cash.amountPen).toBe('400.00');
    expect(summary.cash.amountUsd).toBe('150.00');
  });
});
