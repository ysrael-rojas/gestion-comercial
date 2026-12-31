import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, ledgerEntries, paymentReceipts, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import { businessDate, computeRucCheckDigit } from '@gestion-comercial/domain';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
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

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0] ?? 2026, (parts[1] ?? 1) - 1, parts[2] ?? 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

interface ReceiptApiPayload {
  id: string;
  receiptNumber: string;
  direction: 'in' | 'out';
  saleId: string | null;
  purchaseId: string | null;
  paymentDate: string;
  currency: 'PEN' | 'USD';
  totalAmount: string;
  status: 'issued' | 'voided';
  voidedAt: string | null;
  voidedReason: string | null;
  snapshot: {
    cashTendered: string | null;
    cashChange: string | null;
    remainingBalanceAfter: string;
    counterpartyName: string | null;
    parts: Array<{
      method: string;
      methodLabel: string;
      amount: string;
      referenceNumber: string | null;
    }>;
    allocations: Array<{
      obligationId: string;
      installmentNumber: number;
      allocatedAmount: string;
    }>;
  };
}

describe('Slice 13 integration: Recibos de pago (RP-XXXXXX), vuelto, fecha histórica, PDF, RBAC y RLS', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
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
    tokenAccountantA = await signInBearer(baseUrl, seed.users.accountantA.email, 'Contador1234!');
    tokenSellerA = await signInBearer(baseUrl, seed.users.sellerA.email, 'Vendedor1234!');
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('issues sequential receipts, computes change & FIFO, aligns historical ledger dates, generates PDF, voids on reversal, enforces RBAC & RLS', async () => {
    const today = businessDate();
    const yesterday = shiftIsoDate(today, -1);
    const tomorrow = shiftIsoDate(today, 1);

    // Setup accounts & series in Org A
    const createCashRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Principal Slice 13',
        currency: 'PEN',
        openingBalance: '100.00',
      }),
    });
    expect(createCashRes.status).toBe(201);

    const createYapeRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'wallet',
        name: 'Yape Slice 13',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createYapeRes.status).toBe(201);

    const createB001 = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B001',
        numberingMode: 'auto',
        isDefault: true,
      }),
    });
    expect(createB001.status).toBe(201);

    const createCustomerRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: makeValidRuc('2061112223'),
        legalName: 'Comercial Lima S.A.C.',
      }),
    });
    expect(createCustomerRes.status).toBe(201);
    const customer = (await createCustomerRes.json()) as { id: string };

    const createSupplierRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: makeValidRuc('2064445556'),
        legalName: 'Distribuidora Andina S.A.C.',
      }),
    });
    expect(createSupplierRes.status).toBe(201);
    const supplier = (await createSupplierRes.json()) as { id: string };

    // 1. Split payment + cash change + FIFO across 2 installments + idempotent replay (RP-000001)
    const createCreditSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer.id,
        currency: 'PEN',
        amount: '300.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 30),
        installmentCount: 2,
        installments: [
          { dueDate: shiftIsoDate(today, 15), amount: '150.00' },
          { dueDate: shiftIsoDate(today, 30), amount: '150.00' },
        ],
      }),
    });
    expect(createCreditSaleRes.status).toBe(201);
    const creditSale = (await createCreditSaleRes.json()) as { id: string };

    const splitKey = 'slice13-split-payment-1';
    const splitBody = {
      saleId: creditSale.id,
      parts: [
        { method: '008', amount: '100.00' },
        { method: 'yape', amount: '100.00', referenceNumber: 'YAPE-001' },
      ],
      cashTendered: '120.00',
      note: 'Abono inicial dividido',
    };

    const splitPayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': splitKey,
      },
      body: JSON.stringify(splitBody),
    });
    expect(splitPayRes.status).toBe(201);
    const splitPayData = (await splitPayRes.json()) as {
      payment: { id: string; receiptId: string | null; receiptNumber: string | null };
      payments: Array<{ id: string; receiptId: string | null; receiptNumber: string | null }>;
      receipt: ReceiptApiPayload;
    };

    expect(splitPayData.receipt.receiptNumber).toBe('RP-000001');
    expect(splitPayData.receipt.status).toBe('issued');
    expect(splitPayData.receipt.direction).toBe('in');
    expect(splitPayData.receipt.totalAmount).toBe('200.00');
    expect(splitPayData.receipt.snapshot.cashTendered).toBe('120.00');
    expect(splitPayData.receipt.snapshot.cashChange).toBe('20.00');
    expect(splitPayData.receipt.snapshot.parts).toHaveLength(2);
    expect(splitPayData.receipt.snapshot.allocations).toHaveLength(2);
    expect(splitPayData.receipt.snapshot.allocations[0]?.installmentNumber).toBe(1);
    expect(splitPayData.receipt.snapshot.allocations[0]?.allocatedAmount).toBe('150.00');
    expect(splitPayData.receipt.snapshot.allocations[1]?.installmentNumber).toBe(2);
    expect(splitPayData.receipt.snapshot.allocations[1]?.allocatedAmount).toBe('50.00');
    expect(splitPayData.receipt.snapshot.remainingBalanceAfter).toBe('100.00');
    expect(splitPayData.payments).toHaveLength(2);
    expect(splitPayData.payments[0]?.receiptId).toBe(splitPayData.receipt.id);
    expect(splitPayData.payments[1]?.receiptId).toBe(splitPayData.receipt.id);

    // Idempotent replay
    const splitReplayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': splitKey,
      },
      body: JSON.stringify(splitBody),
    });
    expect(splitReplayRes.status).toBe(201);
    const splitReplayData = (await splitReplayRes.json()) as {
      payments: Array<{ id: string }>;
      receipt: ReceiptApiPayload;
    };
    expect(splitReplayData.receipt.id).toBe(splitPayData.receipt.id);
    expect(splitReplayData.receipt.receiptNumber).toBe('RP-000001');
    expect(splitReplayData.payments).toHaveLength(2);

    // 2. Historical paymentDate aligns ledger_entries.business_date & Cash Flow report
    const createHistSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'external',
        voucherType: '03',
        series: 'B900',
        correlativo: 1,
        counterpartyId: customer.id,
        issueDate: yesterday,
        currency: 'PEN',
        amount: '150.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(createHistSaleRes.status).toBe(201);
    const histSale = (await createHistSaleRes.json()) as { id: string; issueDate: string };
    expect(histSale.issueDate).toBe(yesterday);

    const histPayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice13-hist-pay-1',
      },
      body: JSON.stringify({
        saleId: histSale.id,
        parts: [{ method: '008', amount: '150.00' }],
        paymentDate: yesterday,
      }),
    });
    expect(histPayRes.status).toBe(201);
    const histPayData = (await histPayRes.json()) as {
      payment: { id: string };
      receipt: ReceiptApiPayload;
    };
    expect(histPayData.receipt.receiptNumber).toBe('RP-000002');
    expect(histPayData.receipt.paymentDate).toBe(yesterday);

    const { pool: checkPool, db: checkDb } = createDb(appUserUrl);
    try {
      const ledgerRows = await withOrganization(checkDb, seed.orgA.id, async (tx) =>
        tx
          .select({ businessDate: ledgerEntries.businessDate, direction: ledgerEntries.direction })
          .from(ledgerEntries)
          .where(eq(ledgerEntries.sourcePaymentId, histPayData.payment.id)),
      );
      expect(ledgerRows).toHaveLength(1);
      expect(ledgerRows[0]?.businessDate).toBe(yesterday);
    } finally {
      await checkPool.end();
    }

    const cashFlowHistRes = await fetch(
      `${baseUrl}/api/v1/reports/cash-flow?from=${yesterday}&to=${yesterday}`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(cashFlowHistRes.status).toBe(200);
    const cashFlowHist = (await cashFlowHistRes.json()) as {
      totalInPen: string;
      movements: Array<{ businessDate: string; amount: string; direction: string }>;
    };
    expect(cashFlowHist.totalInPen).toBe('150.00');
    expect(
      cashFlowHist.movements.some(
        (m) => m.businessDate === yesterday && m.amount === '150.00' && m.direction === 'in',
      ),
    ).toBe(true);

    // 3. Invalid paymentDate rejected (< issueDate and > today)
    const createTodaySaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer.id,
        issueDate: today,
        currency: 'PEN',
        amount: '80.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(createTodaySaleRes.status).toBe(201);
    const todaySale = (await createTodaySaleRes.json()) as { id: string };

    const beforeIssueRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice13-bad-date-before',
      },
      body: JSON.stringify({
        saleId: todaySale.id,
        parts: [{ method: '008', amount: '80.00' }],
        paymentDate: yesterday,
      }),
    });
    expect(beforeIssueRes.status).toBe(400);

    const futureDateRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice13-bad-date-future',
      },
      body: JSON.stringify({
        saleId: todaySale.id,
        parts: [{ method: '008', amount: '80.00' }],
        paymentDate: tomorrow,
      }),
    });
    expect(futureDateRes.status).toBe(400);

    // 4. Outgoing purchase payment & obligation payment receipts (sequential RP-000003, RP-000004)
    const createPurchaseRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier.id,
        voucherType: '01',
        series: 'f001',
        correlativo: 101,
        issueDate: today,
        currency: 'PEN',
        amount: '400.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 30),
        installmentCount: 2,
        installments: [
          { dueDate: shiftIsoDate(today, 15), amount: '200.00' },
          { dueDate: shiftIsoDate(today, 30), amount: '200.00' },
        ],
      }),
    });
    expect(createPurchaseRes.status).toBe(201);
    const createdPurchase = (await createPurchaseRes.json()) as {
      purchase: { id: string };
      obligations: Array<{ id: string }>;
    };

    const payPurchaseRes = await fetch(
      `${baseUrl}/api/v1/purchases/${createdPurchase.purchase.id}/pay`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'slice13-purchase-pay-1',
        },
        body: JSON.stringify({
          parts: [{ method: '008', amount: '250.00' }],
          cashTendered: '300.00',
          paymentDate: today,
        }),
      },
    );
    expect(payPurchaseRes.status).toBe(201);
    const payPurchaseData = (await payPurchaseRes.json()) as { receipt: ReceiptApiPayload };
    expect(payPurchaseData.receipt.direction).toBe('out');
    expect(payPurchaseData.receipt.receiptNumber).toBe('RP-000003');
    expect(payPurchaseData.receipt.purchaseId).toBe(createdPurchase.purchase.id);
    expect(payPurchaseData.receipt.snapshot.cashTendered).toBe('300.00');
    expect(payPurchaseData.receipt.snapshot.cashChange).toBe('50.00');
    expect(payPurchaseData.receipt.snapshot.counterpartyName).toBe('Distribuidora Andina S.A.C.');
    expect(payPurchaseData.receipt.snapshot.remainingBalanceAfter).toBe('150.00');

    const secondObligationId = createdPurchase.obligations[1]?.id ?? '';
    expect(secondObligationId).toBeTruthy();

    const payObligationRes = await fetch(
      `${baseUrl}/api/v1/obligations/${secondObligationId}/payments`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'slice13-obligation-pay-1',
        },
        body: JSON.stringify({
          parts: [{ method: 'yape', amount: '150.00', referenceNumber: 'OB-YAPE-9' }],
          paymentDate: today,
        }),
      },
    );
    expect(payObligationRes.status).toBe(201);
    const payObligationData = (await payObligationRes.json()) as { receipt: ReceiptApiPayload };
    expect(payObligationData.receipt.direction).toBe('out');
    expect(payObligationData.receipt.receiptNumber).toBe('RP-000004');
    expect(payObligationData.receipt.snapshot.remainingBalanceAfter).toBe('0.00');

    // 5. PDF receipt endpoint
    const pdfRes = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${splitPayData.receipt.id}/pdf?download=1`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');
    expect(pdfRes.headers.get('content-disposition')).toContain('attachment');
    expect(pdfRes.headers.get('content-disposition')).toContain('RP-000001');
    const pdfBuffer = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    // 6. Payment reversal voids the associated receipt
    const reverseRes = await fetch(
      `${baseUrl}/api/v1/payments/${splitPayData.payments[0]?.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'slice13-reverse-1',
        },
        body: JSON.stringify({ reason: 'Error de cobro en recibo' }),
      },
    );
    expect(reverseRes.status).toBe(200);

    const getVoidedReceiptRes = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${splitPayData.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(getVoidedReceiptRes.status).toBe(200);
    const voidedReceipt = (await getVoidedReceiptRes.json()) as ReceiptApiPayload;
    expect(voidedReceipt.status).toBe('voided');
    expect(voidedReceipt.voidedAt).toBeTruthy();

    // 7. RBAC: Seller (own only) & Accountant (read all)
    const sellerSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer.id,
        currency: 'PEN',
        amount: '60.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(sellerSaleRes.status).toBe(201);
    const sellerSale = (await sellerSaleRes.json()) as { id: string };

    const sellerPayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice13-seller-pay-1',
      },
      body: JSON.stringify({
        saleId: sellerSale.id,
        parts: [{ method: '008', amount: '60.00' }],
      }),
    });
    expect(sellerPayRes.status).toBe(201);
    const sellerPayData = (await sellerPayRes.json()) as {
      payment: { id: string };
      receipt: ReceiptApiPayload;
    };

    const sellerOwnReceipt = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${sellerPayData.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(sellerOwnReceipt.status).toBe(200);

    const sellerOwnPdf = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${sellerPayData.receipt.id}/pdf`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(sellerOwnPdf.status).toBe(200);

    // Seller cannot read Admin's sale receipt (histPayData)
    const sellerOtherReceipt = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${histPayData.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(sellerOtherReceipt.status).toBe(403);

    const sellerOtherPdf = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${histPayData.receipt.id}/pdf`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(sellerOtherPdf.status).toBe(403);

    const sellerListRes = await fetch(`${baseUrl}/api/v1/payment-receipts`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerListRes.status).toBe(200);
    const sellerList = (await sellerListRes.json()) as { items: Array<{ id: string }> };
    expect(sellerList.items.some((r) => r.id === sellerPayData.receipt.id)).toBe(true);
    expect(sellerList.items.some((r) => r.id === histPayData.receipt.id)).toBe(false);

    // Accountant can list, read, and download PDF for all receipts in org
    const accListRes = await fetch(`${baseUrl}/api/v1/payment-receipts`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accListRes.status).toBe(200);
    const accList = (await accListRes.json()) as { items: Array<{ id: string }> };
    expect(accList.items.some((r) => r.id === histPayData.receipt.id)).toBe(true);

    const accGetRes = await fetch(`${baseUrl}/api/v1/payment-receipts/${histPayData.receipt.id}`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accGetRes.status).toBe(200);

    const accPdfRes = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${histPayData.receipt.id}/pdf`,
      { headers: { Authorization: `Bearer ${tokenAccountantA}` } },
    );
    expect(accPdfRes.status).toBe(200);

    // 8. 2-Org RLS Isolation + Immutability Triggers + No DELETE for app_user
    const orgBGetRes = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${sellerPayData.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenAdminB}` } },
    );
    expect(orgBGetRes.status).toBe(404);

    const orgBListRes = await fetch(`${baseUrl}/api/v1/payment-receipts`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBListRes.status).toBe(200);
    const orgBList = (await orgBListRes.json()) as { items: Array<{ id: string }> };
    expect(orgBList.items).toHaveLength(0);

    const { pool: rlsPool, db: rlsDb } = createDb(appUserUrl);
    try {
      const storedReceipts = await withOrganization(rlsDb, seed.orgA.id, async (tx) =>
        tx.select({ id: paymentReceipts.id }).from(paymentReceipts),
      );
      // Exactly 5 receipts issued (RP-000001..RP-000005), proving idempotent replay created no duplicate
      expect(storedReceipts).toHaveLength(5);

      await expect(
        withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx.execute(
            sql`UPDATE payment_receipts SET total_amount = '999.00' WHERE id = ${sellerPayData.receipt.id}`,
          ),
        ),
      ).rejects.toThrow();

      await expect(
        withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx.execute(sql`DELETE FROM payment_receipts WHERE id = ${sellerPayData.receipt.id}`),
        ),
      ).rejects.toThrow();

      await expect(
        withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx.execute(
            sql`UPDATE payments SET receipt_id = NULL WHERE id = ${sellerPayData.payment.id}`,
          ),
        ),
      ).rejects.toThrow();
    } finally {
      await rlsPool.end();
    }
  });

  it('issues unique sequential RP-XXXXXX receipt numbers under concurrent payments', async () => {
    const customersRes = await fetch(`${baseUrl}/api/v1/counterparties?role=customer&limit=10`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(customersRes.status).toBe(200);
    const customersList = (await customersRes.json()) as {
      items: Array<{ id: string; documentType: string }>;
    };
    const customer = customersList.items.find((c) => c.documentType === '6');
    expect(customer).toBeTruthy();

    const saleIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const saleRes = await fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          origin: 'this_system',
          voucherType: '03',
          counterpartyId: customer?.id,
          amount: '50.00',
          includesIgv: true,
          currency: 'PEN',
          paymentCondition: 'cash',
        }),
      });
      expect(saleRes.status).toBe(201);
      const saleData = (await saleRes.json()) as { id: string };
      saleIds.push(saleData.id);
    }

    const payResponses = await Promise.all(
      saleIds.map((saleId, idx) =>
        fetch(`${baseUrl}/api/v1/payments`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenAdminA}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': `concurrent-receipt-${idx}-${saleId}`,
          },
          body: JSON.stringify({
            saleId,
            method: '008',
            amount: '50.00',
          }),
        }),
      ),
    );

    const receiptNumbers: string[] = [];
    for (const res of payResponses) {
      expect(res.status).toBe(201);
      const payload = (await res.json()) as { receipt: ReceiptApiPayload };
      expect(payload.receipt.receiptNumber).toMatch(/^RP-\d{6}$/);
      receiptNumbers.push(payload.receipt.receiptNumber);
    }

    expect(new Set(receiptNumbers).size).toBe(3);
  });
});
