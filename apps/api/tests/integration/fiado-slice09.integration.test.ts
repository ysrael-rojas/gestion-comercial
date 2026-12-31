import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createDb,
  ledgerEntries,
  paymentObligations,
  withOrganization,
} from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import { businessDate, computeRucCheckDigit } from '@gestion-comercial/domain';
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

function makeValidRuc(baseTenDigits: string): string {
  return `${baseTenDigits}${computeRucCheckDigit(baseTenDigits)}`;
}

function addDaysIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((part) => Number(part));
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

describe('Slice 09 integration: Fiado (cuotas, abonos parciales/divididos, concurrencia, reversión, CASL, RLS)', () => {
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

  it('creates credit sales without touching ledger, supports split/partial payments, prevents concurrent overpayments, handles payables, reopens on reversal, enforces CASL & RLS', async () => {
    const today = businessDate(new Date());
    const yesterday = addDaysIsoDate(today, -1);
    const plus15 = addDaysIsoDate(today, 15);

    // 1. Setup accounts & default Boleta series in Org A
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
      return (await res.json()) as { id: string; balance: string };
    };

    const cashAcc = await createAccount({
      kind: 'cash_box',
      name: 'Caja Principal',
      currency: 'PEN',
      openingBalance: '500.00',
    });
    const yapeAcc = await createAccount({
      kind: 'wallet',
      name: 'Yape Tienda',
      currency: 'PEN',
      openingBalance: '200.00',
    });
    const bcpAcc = await createAccount({
      kind: 'bank',
      name: 'BCP Soles',
      bankName: 'BCP',
      currency: 'PEN',
      openingBalance: '1000.00',
    });

    const seriesRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B090',
        numberingMode: 'auto',
        validFrom: yesterday,
        isDefault: true,
      }),
    });
    expect(seriesRes.status).toBe(201);

    // Customer & Supplier
    const customerRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        documentType: '1',
        documentNumber: '42345678',
        legalName: 'Rosa Paredes Vela',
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
        documentNumber: makeValidRuc('2059988776'),
        legalName: 'Mayorista Centro S.A.C.',
        tradeName: 'Mayorista Centro',
        isCustomer: false,
        isSupplier: true,
        paymentTermsDays: 10,
      }),
    });
    expect(supplierRes.status).toBe(201);
    const supplierA = (await supplierRes.json()) as { id: string };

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

    // 2. Credit sale rejections: unidentified customer, mismatched installments sum
    const rejectNoCustomer = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificar.id,
        amount: '200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: plus15,
        installmentCount: 2,
        installments: [
          { dueDate: today, amount: '100.00' },
          { dueDate: plus15, amount: '100.00' },
        ],
      }),
    });
    expect(rejectNoCustomer.status).toBe(400);

    const rejectMismatch = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        amount: '200.00',
        includesIgv: true,
        counterpartyId: customerA.id,
        paymentCondition: 'credit',
        creditDueDate: plus15,
        installmentCount: 2,
        installments: [
          { dueDate: today, amount: '100.00' },
          { dueDate: plus15, amount: '99.00' },
        ],
      }),
    });
    expect(rejectMismatch.status).toBe(400);

    // 3. Valid 2-installment credit sale by Seller (S/ 200.00 -> S/ 100.00 + S/ 100.00), ZERO ledger entries
    const creditRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        amount: '200.00',
        includesIgv: true,
        counterpartyId: customerA.id,
        paymentCondition: 'credit',
        creditDueDate: plus15,
        installmentCount: 2,
        installments: [
          { dueDate: today, amount: '100.00' },
          { dueDate: plus15, amount: '100.00' },
        ],
      }),
    });
    expect(creditRes.status).toBe(201);
    const creditJson = (await creditRes.json()) as {
      id: string;
      voucherNumber: string;
      total: string;
      obligations: Array<{ id: string; dueDate: string; expectedAmount: string; status: string }>;
    };
    expect(creditJson.total).toBe('200.00');
    expect(creditJson.obligations).toHaveLength(2);
    expect(creditJson.obligations[0]?.status).toBe('pending');
    expect(creditJson.obligations[1]?.status).toBe('pending');

    const { pool: checkPool, db: checkDb } = createDb(appUserUrl);
    try {
      await withOrganization(checkDb, seed.orgA.id, async (tx) => {
        const ledgerRows = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.organizationId, seed.orgA.id));
        expect(ledgerRows).toHaveLength(0);

        // Move installment #1 dueDate to yesterday to exercise dynamic overdue detection
        const firstObId = creditJson.obligations[0]?.id;
        if (firstObId) {
          await tx
            .update(paymentObligations)
            .set({ dueDate: yesterday })
            .where(eq(paymentObligations.id, firstObId));
        }
      });
    } finally {
      await checkPool.end();
    }

    // 4. Verify dynamic isOverdue calculation & overdueOnly filter
    const listAllRes = await fetch(`${baseUrl}/api/v1/obligations?kind=receivable`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(listAllRes.status).toBe(200);
    const listAll = (await listAllRes.json()) as {
      summary: {
        pendingTotalPen: string;
        pendingCount: number;
        overdueTotalPen: string;
        overdueCount: number;
      };
      items: Array<{
        id: string;
        isOverdue: boolean;
        daysOverdue: number;
        installmentNumber: number;
        totalInstallments: number;
      }>;
    };
    expect(listAll.summary.pendingTotalPen).toBe('200.00');
    expect(listAll.summary.pendingCount).toBe(2);
    expect(listAll.summary.overdueTotalPen).toBe('100.00');
    expect(listAll.summary.overdueCount).toBe(1);
    expect(listAll.items[0]?.isOverdue).toBe(true);
    expect(listAll.items[0]?.daysOverdue).toBe(1);
    expect(listAll.items[0]?.installmentNumber).toBe(1);
    expect(listAll.items[0]?.totalInstallments).toBe(2);
    expect(listAll.items[1]?.isOverdue).toBe(false);

    const overdueRes = await fetch(
      `${baseUrl}/api/v1/obligations?kind=receivable&overdueOnly=true`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(overdueRes.status).toBe(200);
    const overdueJson = (await overdueRes.json()) as typeof listAll;
    expect(overdueJson.items).toHaveLength(1);
    expect(overdueJson.items[0]?.id).toBe(creditJson.obligations[0]?.id);

    const ob1Id = creditJson.obligations[0]?.id ?? '';
    const ob2Id = creditJson.obligations[1]?.id ?? '';

    // 5. Split payment on installment #1: S/ 60.00 Yape + S/ 40.00 Efectivo with idempotent replay
    const splitRes = await fetch(`${baseUrl}/api/v1/obligations/${ob1Id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Idempotency-Key': 'slice09-split-ob1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parts: [
          { method: 'yape', amount: '60.00', referenceNumber: 'YP-091' },
          { method: '008', amount: '40.00' },
        ],
        note: 'Abono dividido',
      }),
    });
    expect(splitRes.status).toBe(201);
    const splitJson = (await splitRes.json()) as {
      obligation: {
        status: string;
        paidAmount: string;
        remainingAmount: string;
        isOverdue: boolean;
      };
      payments: Array<{ id: string; method: string; amount: string }>;
      ledgerEntries: Array<{ id: string; direction: string; amount: string; accountId: string }>;
    };
    expect(splitJson.obligation.status).toBe('settled');
    expect(splitJson.obligation.paidAmount).toBe('100.00');
    expect(splitJson.obligation.remainingAmount).toBe('0.00');
    expect(splitJson.obligation.isOverdue).toBe(false);
    expect(splitJson.payments).toHaveLength(2);
    expect(splitJson.ledgerEntries).toHaveLength(2);

    // Replay same Idempotency-Key returns identical payments without duplicating ledger rows
    const replaySplitRes = await fetch(`${baseUrl}/api/v1/obligations/${ob1Id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Idempotency-Key': 'slice09-split-ob1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parts: [
          { method: 'yape', amount: '60.00', referenceNumber: 'YP-091' },
          { method: '008', amount: '40.00' },
        ],
        note: 'Abono dividido',
      }),
    });
    expect(replaySplitRes.status).toBe(201);
    const replaySplitJson = (await replaySplitRes.json()) as typeof splitJson;
    expect(replaySplitJson.payments.map((p) => p.id)).toEqual(splitJson.payments.map((p) => p.id));

    // 6. Reverse one payment (S/ 40.00 Efectivo) -> obligation #1 reopens settled -> partial!
    const efectivoPaymentId = splitJson.payments.find((p) => p.method === '008')?.id ?? '';
    expect(efectivoPaymentId).toBeTruthy();

    // Seller & Cashier denied on reverse (403)
    const sellerReverseDenied = await fetch(
      `${baseUrl}/api/v1/payments/${efectivoPaymentId}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenSellerA}`,
          'Idempotency-Key': 'slice09-rev-denied',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ reason: 'No autorizado' }),
      },
    );
    expect(sellerReverseDenied.status).toBe(403);

    const adminReverseRes = await fetch(`${baseUrl}/api/v1/payments/${efectivoPaymentId}/reverse`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice09-rev-ob1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'Corrección de monto' }),
    });
    expect(adminReverseRes.status).toBe(200);
    const reversedJson = (await adminReverseRes.json()) as {
      obligation: { status: string; settledAmount: string; remainingAmount: string };
    };
    expect(reversedJson.obligation.status).toBe('partial');
    expect(reversedJson.obligation.settledAmount).toBe('60.00');
    expect(reversedJson.obligation.remainingAmount).toBe('40.00');

    // 7. Concurrent overpayment protection on installment #2 (S/ 100.00 remaining)
    const [race1, race2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/obligations/${ob2Id}/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenSellerA}`,
          'Idempotency-Key': 'slice09-race-a',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ parts: [{ method: 'yape', amount: '100.00' }] }),
      }),
      fetch(`${baseUrl}/api/v1/obligations/${ob2Id}/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Idempotency-Key': 'slice09-race-b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ parts: [{ method: '008', amount: '100.00' }] }),
      }),
    ]);
    expect([race1.status, race2.status].sort()).toEqual([201, 409]);

    // 8. Multi-installment Purchase + partial outgoing payment (Por pagar)
    const creditPurchaseRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'F090',
        correlativo: 1,
        amount: '300.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: plus15,
        installmentCount: 2,
        installments: [
          { dueDate: today, amount: '150.00' },
          { dueDate: plus15, amount: '150.00' },
        ],
      }),
    });
    expect(creditPurchaseRes.status).toBe(201);

    const payablesRes = await fetch(`${baseUrl}/api/v1/obligations?kind=payable`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(payablesRes.status).toBe(200);
    const payablesJson = (await payablesRes.json()) as {
      summary: { pendingTotalPen: string; pendingCount: number };
      items: Array<{
        id: string;
        expectedAmount: string;
        installmentNumber: number;
        totalInstallments: number;
      }>;
    };
    expect(payablesJson.summary.pendingTotalPen).toBe('300.00');
    expect(payablesJson.items).toHaveLength(2);
    expect(payablesJson.items[0]?.totalInstallments).toBe(2);

    const payOb1Id = payablesJson.items[0]?.id ?? '';

    // Cashier cannot pay from bank account (403)
    const cashierBankDenied = await fetch(`${baseUrl}/api/v1/obligations/${payOb1Id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Idempotency-Key': 'slice09-cashier-bank',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parts: [{ method: '003', amount: '50.00', accountId: bcpAcc.id, referenceNumber: 'TR-1' }],
      }),
    });
    expect(cashierBankDenied.status).toBe(403);

    // Admin pays S/ 50.00 partial from BCP
    const payOutRes = await fetch(`${baseUrl}/api/v1/obligations/${payOb1Id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice09-pay-ob1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        parts: [
          { method: '003', amount: '50.00', accountId: bcpAcc.id, referenceNumber: 'OP-300' },
        ],
      }),
    });
    expect(payOutRes.status).toBe(201);
    const payOutJson = (await payOutRes.json()) as {
      obligation: { status: string; paidAmount: string; remainingAmount: string };
      ledgerEntries: Array<{ direction: string; amount: string; accountId: string }>;
    };
    expect(payOutJson.obligation.status).toBe('partial');
    expect(payOutJson.obligation.paidAmount).toBe('50.00');
    expect(payOutJson.obligation.remainingAmount).toBe('100.00');
    expect(payOutJson.ledgerEntries[0]?.direction).toBe('out');
    expect(payOutJson.ledgerEntries[0]?.accountId).toBe(bcpAcc.id);

    // Check updated balances: Cash (500 + 40 - 40 reversed = 500), Yape (200 + 60 + 100 = 360), BCP (1000 - 50 = 950)
    const accAfterRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    const accAfter = (await accAfterRes.json()) as {
      items: Array<{ id: string; balance: string }>;
    };
    expect(accAfter.items.find((a) => a.id === cashAcc.id)?.balance).toBe('500.00');
    expect(accAfter.items.find((a) => a.id === yapeAcc.id)?.balance).toBe('360.00');
    expect(accAfter.items.find((a) => a.id === bcpAcc.id)?.balance).toBe('950.00');

    // 9. CASL RBAC & RLS isolation
    const sellerPayablesDenied = await fetch(`${baseUrl}/api/v1/obligations?kind=payable`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerPayablesDenied.status).toBe(403);

    const accountantReadOk = await fetch(`${baseUrl}/api/v1/obligations?kind=payable`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantReadOk.status).toBe(200);

    const accountantMutDenied = await fetch(`${baseUrl}/api/v1/obligations/${payOb1Id}/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Idempotency-Key': 'slice09-acc-denied',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ parts: [{ method: '008', amount: '10.00' }] }),
    });
    expect(accountantMutDenied.status).toBe(403);

    const orgBReceivablesRes = await fetch(`${baseUrl}/api/v1/obligations?kind=receivable`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBReceivablesRes.status).toBe(200);
    const orgBReceivables = (await orgBReceivablesRes.json()) as { items: unknown[] };
    expect(orgBReceivables.items).toHaveLength(0);

    // Ensure payment_obligations column list still has no persisted overdue column
    const { pool: schemaPool, db: schemaDb } = createDb(appUserUrl);
    try {
      await withOrganization(schemaDb, seed.orgA.id, async (tx) => {
        const rows = await tx
          .select()
          .from(paymentObligations)
          .where(and(eq(paymentObligations.organizationId, seed.orgA.id)))
          .limit(1);
        expect(rows[0]).toBeDefined();
        expect('overdue' in (rows[0] ?? {})).toBe(false);
      });
    } finally {
      await schemaPool.end();
    }
  });
});
