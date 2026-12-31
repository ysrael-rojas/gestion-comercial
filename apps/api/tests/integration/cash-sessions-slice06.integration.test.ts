import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cashAdjustments,
  cashSessions,
  createDb,
  ledgerEntries,
  withOrganization,
} from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { and, eq } from 'drizzle-orm';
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

function emptyCounts() {
  return {
    billetes: { '200': 0, '100': 0, '50': 0, '20': 0, '10': 0 },
    monedas: { '5': 0, '2': 0, '1': 0, '0.50': 0, '0.20': 0, '0.10': 0 },
  };
}

async function expectPgError(fn: () => Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  const cause =
    caught && typeof caught === 'object' && 'cause' in caught
      ? (caught as { cause?: unknown }).cause
      : caught;
  const text =
    cause instanceof Error
      ? `${cause.message} ${(cause as { constraint?: string }).constraint ?? ''} ${(cause as { code?: string }).code ?? ''}`
      : String(caught);
  expect(text).toMatch(pattern);
}

describe('Slice 06 integration: Sesiones de caja, conteo PEN, cierre atómico, ajustes CASL, inmutabilidad y RLS', () => {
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
      throw new Error('Failed to bind test HTTP server');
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

  it('enforces single open session per cash_box, server denomination sum, CASL approvals, atomic ledger writes, triggers and 2-org RLS', async () => {
    // 1. Setup Caja principal, Yape, BCP (Org A), serie B001 (Org A) y Caja Luna (Org B)
    const createCashRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja principal',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createCashRes.status).toBe(201);
    const cashBoxA = (await createCashRes.json()) as { id: string };

    const createWalletRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'wallet',
        name: 'Yape negocio',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createWalletRes.status).toBe(201);

    const createBankRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP Soles',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createBankRes.status).toBe(201);
    const bankAccountA = (await createBankRes.json()) as { id: string };

    const createSeriesRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B001',
        numberingMode: 'auto',
        lastUsedCorrelativo: 0,
        isDefault: true,
      }),
    });
    expect(createSeriesRes.status).toBe(201);

    const createCashBRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminB}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Luna',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createCashBRes.status).toBe(201);
    const cashBoxB = (await createCashBRes.json()) as { id: string };

    // 2. Role access checks: Seller denied, Accountant read-only, invalid account rejected
    const sellerCurrent = await fetch(`${baseUrl}/api/v1/cash-sessions/current`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerCurrent.status).toBe(403);

    const sellerOpen = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'seller-open-attempt',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '100.00' }),
    });
    expect(sellerOpen.status).toBe(403);

    const accountantCurrent = await fetch(`${baseUrl}/api/v1/cash-sessions/current`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantCurrent.status).toBe(200);
    const accountantJson = (await accountantCurrent.json()) as {
      session: null | { id: string };
      canApproveAdjustment: boolean;
    };
    expect(accountantJson.session).toBeNull();
    expect(accountantJson.canApproveAdjustment).toBe(false);

    const accountantOpen = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'acc-open-attempt',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '100.00' }),
    });
    expect(accountantOpen.status).toBe(403);

    const missingKeyOpen = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '200.00' }),
    });
    expect(missingKeyOpen.status).toBe(400);

    const openBankAttempt = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'open-bank-invalid',
      },
      body: JSON.stringify({ accountId: bankAccountA.id, openingAmount: '100.00' }),
    });
    expect(openBankAttempt.status).toBe(400);

    // 3. Cashier opens Caja principal with S/ 200.00 + idempotency + 409 openSessionId
    const openKey1 = 'open-cash-session-1';
    const openRes1 = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': openKey1,
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '200.00' }),
    });
    expect(openRes1.status).toBe(201);
    const session1 = (await openRes1.json()) as {
      id: string;
      status: string;
      openingAmount: string;
    };
    expect(session1.status).toBe('open');
    expect(session1.openingAmount).toBe('200.00');

    // Same key replay
    const openReplay = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': openKey1,
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '200.00' }),
    });
    expect(openReplay.status).toBe(201);
    const replayJson = (await openReplay.json()) as { id: string };
    expect(replayJson.id).toBe(session1.id);

    // Different key while open -> 409 with openSessionId
    const duplicateOpenRes = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'open-cash-session-dup',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '100.00' }),
    });
    expect(duplicateOpenRes.status).toBe(409);
    const duplicateOpenProblem = (await duplicateOpenRes.json()) as { openSessionId?: string };
    expect(duplicateOpenProblem.openSessionId).toBe(session1.id);

    // Direct DB partial unique index enforcement (cash_sessions_one_open_per_account_unique)
    const { pool: runtimePool, db: runtimeDb } = createDb(appUserUrl);
    try {
      await expectPgError(
        () =>
          withOrganization(runtimeDb, seed.orgA.id, async (tx) => {
            await tx.insert(cashSessions).values({
              organizationId: seed.orgA.id,
              accountId: cashBoxA.id,
              status: 'open',
              openedAt: new Date(),
              openedBy: seed.users.adminA.id,
              openingAmount: '50.00',
            });
          }),
        /cash_sessions_one_open_per_account_unique|duplicate key|23505/i,
      );
    } finally {
      await runtimePool.end();
    }

    // 4. Register Slice 5 cash sale (S/ 1,300.00 in cash), non-cash Yape sale (S/ 500.00), and cash outflow (S/ 50.00)
    const custRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '41234567',
        legalName: 'Juan Pérez Prueba',
      }),
    });
    expect(custRes.status).toBe(201);
    const identifiedCust = (await custRes.json()) as { id: string };

    const cpListRes = await fetch(`${baseUrl}/api/v1/counterparties?role=customer`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    const cpList = (await cpListRes.json()) as {
      items: Array<{ id: string; documentType: string }>;
    };
    let sinIdentificar = cpList.items.find((c) => c.documentType === '0');
    if (!sinIdentificar) {
      const createUnidRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isCustomer: true,
          isSupplier: false,
          documentType: '0',
          documentNumber: '00000000',
          legalName: 'Sin identificar',
        }),
      });
      expect(createUnidRes.status).toBe(201);
      sinIdentificar = (await createUnidRes.json()) as { id: string; documentType: string };
    }

    const cashSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: identifiedCust.id,
        currency: 'PEN',
        amount: '1300.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(cashSaleRes.status).toBe(201);
    const cashSale = (await cashSaleRes.json()) as { id: string };

    const cashCollectRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'collect-cash-1300',
      },
      body: JSON.stringify({
        saleId: cashSale.id,
        amount: '1300.00',
        method: '008',
        accountId: cashBoxA.id,
      }),
    });
    expect(cashCollectRes.status).toBe(201);

    const yapeSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificar.id,
        currency: 'PEN',
        amount: '500.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(yapeSaleRes.status).toBe(201);
    const yapeSale = (await yapeSaleRes.json()) as { id: string };

    const yapeCollectRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'collect-yape-500',
      },
      body: JSON.stringify({
        saleId: yapeSale.id,
        amount: '500.00',
        method: 'yape',
        referenceNumber: '998877',
      }),
    });
    expect(yapeCollectRes.status).toBe(201);

    const outflowRes = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'cash-outflow-50',
      },
      body: JSON.stringify({
        accountId: cashBoxA.id,
        direction: 'out',
        amount: '50.00',
        note: 'Compra de agua',
      }),
    });
    expect(outflowRes.status).toBe(201);

    const currentRes = await fetch(`${baseUrl}/api/v1/cash-sessions/current`, {
      headers: { Authorization: `Bearer ${tokenCashierA}` },
    });
    expect(currentRes.status).toBe(200);
    const currentJson = (await currentRes.json()) as {
      session: { id: string };
      breakdown: {
        openingAmount: string;
        cashSalesIn: string;
        otherIn: string;
        totalIn: string;
        totalOut: string;
        expectedAmount: string;
      };
      canApproveAdjustment: boolean;
    };
    expect(currentJson.session.id).toBe(session1.id);
    expect(currentJson.canApproveAdjustment).toBe(false);
    expect(currentJson.breakdown).toEqual({
      openingAmount: '200.00',
      cashSalesIn: '1300.00',
      otherIn: '0.00',
      totalIn: '1300.00',
      totalOut: '50.00',
      expectedAmount: '1450.00',
    });

    // 5. Exact match close by Cashier: 200*2 + 100*8 + 50*3 + 20*5 = 1450.00
    const closeCounts1 = emptyCounts();
    closeCounts1.billetes['200'] = 2;
    closeCounts1.billetes['100'] = 8;
    closeCounts1.billetes['50'] = 3;
    closeCounts1.billetes['20'] = 5;

    const closeKey1 = 'close-session-1';
    const closeRes1 = await fetch(`${baseUrl}/api/v1/cash-sessions/${session1.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': closeKey1,
      },
      body: JSON.stringify({
        denominationCounts: closeCounts1,
        registerAdjustment: false,
      }),
    });
    expect(closeRes1.status).toBe(200);
    const closed1 = (await closeRes1.json()) as {
      session: {
        status: string;
        expectedAmount: string;
        countedAmount: string;
        differenceAmount: string;
        adjustment: null;
      };
      closingLedgerEntry: { direction: string; amount: string; sourceType: string } | null;
      adjustmentLedgerEntry: null;
    };
    expect(closed1.session.status).toBe('closed');
    expect(closed1.session.expectedAmount).toBe('1450.00');
    expect(closed1.session.countedAmount).toBe('1450.00');
    expect(closed1.session.differenceAmount).toBe('0.00');
    expect(closed1.session.adjustment).toBeNull();
    expect(closed1.adjustmentLedgerEntry).toBeNull();
    expect(closed1.closingLedgerEntry?.direction).toBe('out');
    expect(closed1.closingLedgerEntry?.amount).toBe('1450.00');
    expect(closed1.closingLedgerEntry?.sourceType).toBe('cash_session');

    // Idempotent retry on close
    const closeReplay1 = await fetch(`${baseUrl}/api/v1/cash-sessions/${session1.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': closeKey1,
      },
      body: JSON.stringify({
        denominationCounts: closeCounts1,
        registerAdjustment: false,
      }),
    });
    expect(closeReplay1.status).toBe(200);

    // Second close with different key -> 409
    const closeTwiceRes = await fetch(`${baseUrl}/api/v1/cash-sessions/${session1.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'close-session-1-again',
      },
      body: JSON.stringify({
        denominationCounts: closeCounts1,
        registerAdjustment: false,
      }),
    });
    expect(closeTwiceRes.status).toBe(409);

    // Immutability trigger & no DELETE grants check
    const { pool: triggerPool, db: triggerDb } = createDb(appUserUrl);
    try {
      await expectPgError(
        () =>
          withOrganization(triggerDb, seed.orgA.id, async (tx) => {
            await tx
              .update(cashSessions)
              .set({ closingNote: 'Tampered' })
              .where(eq(cashSessions.id, session1.id));
          }),
        /immutable|23514/i,
      );

      await expectPgError(
        () =>
          withOrganization(triggerDb, seed.orgA.id, async (tx) => {
            await tx.delete(cashSessions).where(eq(cashSessions.id, session1.id));
          }),
        /permission denied|42501/i,
      );

      const sessionEntries = await withOrganization(triggerDb, seed.orgA.id, async (tx) =>
        tx
          .select()
          .from(ledgerEntries)
          .where(
            and(
              eq(ledgerEntries.organizationId, seed.orgA.id),
              eq(ledgerEntries.sourceCashSessionId, session1.id),
            ),
          ),
      );
      expect(sessionEntries.length).toBe(2); // 1 open + 1 close (no duplicates)
    } finally {
      await triggerPool.end();
    }

    // 6. Session 2: Shortage of S/ 20.00 -> Cashier cannot approve adjustment (403), can leave difference
    const openRes2 = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'open-session-2',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '100.00' }),
    });
    expect(openRes2.status).toBe(201);
    const session2 = (await openRes2.json()) as { id: string };

    const counts80 = emptyCounts();
    counts80.billetes['20'] = 4; // 80.00 vs 100.00 expected (-20.00 shortage)

    const cashierAdjAttempt = await fetch(`${baseUrl}/api/v1/cash-sessions/${session2.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'close-session-2-cashier-adj',
      },
      body: JSON.stringify({
        denominationCounts: counts80,
        registerAdjustment: true,
        adjustmentReason: 'Intento de cajero',
      }),
    });
    expect(cashierAdjAttempt.status).toBe(403);

    const cashierLeaveDiff = await fetch(`${baseUrl}/api/v1/cash-sessions/${session2.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'close-session-2-leave',
      },
      body: JSON.stringify({
        denominationCounts: counts80,
        registerAdjustment: false,
        closingNote: 'Pendiente de revisar por administración',
      }),
    });
    expect(cashierLeaveDiff.status).toBe(200);
    const closed2 = (await cashierLeaveDiff.json()) as {
      session: { differenceAmount: string; adjustment: null };
    };
    expect(closed2.session.differenceAmount).toBe('-20.00');
    expect(closed2.session.adjustment).toBeNull();

    // 7. Session 3: Admin closes with shortage adjustment (direction = 'out', amount = '20.00')
    const openRes3 = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'open-session-3',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '100.00' }),
    });
    expect(openRes3.status).toBe(201);
    const session3 = (await openRes3.json()) as { id: string };

    const adminShortageClose = await fetch(`${baseUrl}/api/v1/cash-sessions/${session3.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'close-session-3-admin-adj',
      },
      body: JSON.stringify({
        denominationCounts: counts80,
        registerAdjustment: true,
        adjustmentReason: 'Vuelto mal entregado en turno tarde',
      }),
    });
    expect(adminShortageClose.status).toBe(200);
    const closed3 = (await adminShortageClose.json()) as {
      session: {
        differenceAmount: string;
        adjustment: { direction: string; amount: string; approvedBy: string; reason: string };
      };
      breakdown: { expectedAmount: string };
      adjustmentLedgerEntry: { direction: string; amount: string; sourceType: string } | null;
    };
    expect(closed3.session.differenceAmount).toBe('-20.00');
    expect(closed3.session.adjustment.direction).toBe('out');
    expect(closed3.session.adjustment.amount).toBe('20.00');
    expect(closed3.session.adjustment.approvedBy).toBe(seed.users.adminA.id);
    expect(closed3.adjustmentLedgerEntry?.sourceType).toBe('adjustment');
    expect(closed3.adjustmentLedgerEntry?.direction).toBe('out');

    // Replay close of session 3 returns frozen pre-adjustment breakdown (expectedAmount: 100.00)
    const replay3 = await fetch(`${baseUrl}/api/v1/cash-sessions/${session3.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'close-session-3-admin-adj',
      },
      body: JSON.stringify({
        denominationCounts: counts80,
        registerAdjustment: true,
        adjustmentReason: 'Vuelto mal entregado en turno tarde',
      }),
    });
    expect(replay3.status).toBe(200);
    const replay3Json = (await replay3.json()) as { breakdown: { expectedAmount: string } };
    expect(replay3Json.breakdown.expectedAmount).toBe('100.00');

    // 8. Session 4: Admin closes with surplus adjustment (50*1 + 10*1 + 2*1 + 0.50*1 = 62.50 vs 50.00)
    const openRes4 = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'open-session-4',
      },
      body: JSON.stringify({ accountId: cashBoxA.id, openingAmount: '50.00' }),
    });
    expect(openRes4.status).toBe(201);
    const session4 = (await openRes4.json()) as { id: string };

    const counts6250 = emptyCounts();
    counts6250.billetes['50'] = 1;
    counts6250.billetes['10'] = 1;
    counts6250.monedas['2'] = 1;
    counts6250.monedas['0.50'] = 1;

    const adminSurplusClose = await fetch(`${baseUrl}/api/v1/cash-sessions/${session4.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'close-session-4-surplus',
      },
      body: JSON.stringify({
        denominationCounts: counts6250,
        registerAdjustment: true,
        adjustmentReason: 'Sobrante encontrado en caja',
      }),
    });
    expect(adminSurplusClose.status).toBe(200);
    const closed4 = (await adminSurplusClose.json()) as {
      session: {
        countedAmount: string;
        differenceAmount: string;
        adjustment: { direction: string; amount: string };
      };
      adjustmentLedgerEntry: { direction: string; amount: string } | null;
    };
    expect(closed4.session.countedAmount).toBe('62.50');
    expect(closed4.session.differenceAmount).toBe('12.50');
    expect(closed4.session.adjustment.direction).toBe('in');
    expect(closed4.session.adjustment.amount).toBe('12.50');
    expect(closed4.adjustmentLedgerEntry?.direction).toBe('in');

    // History check (4 closed sessions in Org A)
    const listOrgA = await fetch(`${baseUrl}/api/v1/cash-sessions`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(listOrgA.status).toBe(200);
    const listOrgAJson = (await listOrgA.json()) as { items: Array<{ id: string }> };
    expect(listOrgAJson.items.length).toBe(4);

    // 9. Multi-org RLS isolation (Org B)
    const listOrgB = await fetch(`${baseUrl}/api/v1/cash-sessions`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(listOrgB.status).toBe(200);
    const listOrgBJson = (await listOrgB.json()) as { items: Array<{ id: string }> };
    expect(listOrgBJson.items.length).toBe(0);

    const openOrgB = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'open-org-b-1',
      },
      body: JSON.stringify({ accountId: cashBoxB.id, openingAmount: '300.00' }),
    });
    expect(openOrgB.status).toBe(201);

    const crossCloseAttempt = await fetch(`${baseUrl}/api/v1/cash-sessions/${session1.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'cross-org-close',
      },
      body: JSON.stringify({ denominationCounts: emptyCounts(), registerAdjustment: false }),
    });
    expect(crossCloseAttempt.status).toBe(404);

    // Verify cash_adjustments RLS directly as app_user
    const { pool: rlsPool, db: rlsDb } = createDb(appUserUrl);
    try {
      const orgBAdjustments = await withOrganization(rlsDb, seed.orgB.id, async (tx) =>
        tx.select().from(cashAdjustments),
      );
      expect(orgBAdjustments.length).toBe(0);
    } finally {
      await rlsPool.end();
    }
  });
});
