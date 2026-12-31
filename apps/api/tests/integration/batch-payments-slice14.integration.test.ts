import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createDb,
  ledgerEntries,
  paymentAllocations,
  paymentReceipts,
  payments,
  withOrganization,
} from '@gestion-comercial/db';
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

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0] ?? 2026, (parts[1] ?? 1) - 1, parts[2] ?? 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

interface BatchPayApiResponse {
  payments: Array<{
    id: string;
    saleId: string | null;
    purchaseId: string | null;
    counterpartyId: string | null;
    receiptId: string | null;
    receiptNumber: string | null;
    method: string;
    amount: string;
    status: string;
  }>;
  allocations: Array<{
    id: string;
    paymentId: string;
    obligationId: string;
    allocatedAmount: string;
  }>;
  obligations: Array<{
    id: string;
    status: string;
    settledAmount: string;
    remainingAmount: string;
  }>;
  ledgerEntries: Array<{
    id: string;
    businessDate: string;
    amount: string;
    direction: string;
  }>;
  receipt: {
    id: string;
    receiptNumber: string;
    direction: 'in' | 'out';
    saleId: string | null;
    purchaseId: string | null;
    counterpartyId: string | null;
    paymentDate: string;
    currency: 'PEN' | 'USD';
    totalAmount: string;
    status: 'issued' | 'voided';
    snapshot: {
      voucherNumber: string | null;
      cashTendered: string | null;
      cashChange: string | null;
      remainingBalanceAfter: string;
      parts: Array<{ paymentId: string; method: string; amount: string }>;
      allocations: Array<{
        obligationId: string;
        voucherNumber?: string | null;
        installmentNumber: number;
        totalInstallments: number;
        allocatedAmount: string;
        remainingAfter: string;
      }>;
    };
  };
}

describe('Slice 14 integration: Pago multi-comprobante (FIFO y manual), bancarización, anulación, reversión, RBAC y RLS', () => {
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

  it('handles FIFO & manual batch payments across vouchers, Ley 28194, void protection, full reversal, RBAC, triggers & RLS', async () => {
    const today = businessDate();
    const yesterday = shiftIsoDate(today, -1);

    // Setup Org A accounts & series
    const cashAccRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Slice 14',
        currency: 'PEN',
        openingBalance: '1000.00',
      }),
    });
    expect(cashAccRes.status).toBe(201);

    const yapeAccRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'wallet',
        name: 'Yape Slice 14',
        currency: 'PEN',
        openingBalance: '500.00',
      }),
    });
    expect(yapeAccRes.status).toBe(201);

    const usdBankRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP USD Slice 14',
        bankName: 'BCP',
        currency: 'USD',
        openingBalance: '500.00',
      }),
    });
    expect(usdBankRes.status).toBe(201);
    const usdBank = (await usdBankRes.json()) as { id: string };

    const seriesRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B014',
        numberingMode: 'auto',
        isDefault: true,
      }),
    });
    expect(seriesRes.status).toBe(201);

    // Disable reference requirement on Efectivo/Yape if needed? Keep Yape with ref and Efectivo without ref.
    const cust1Res = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: makeValidRuc('2061414141'),
        legalName: 'Cliente Batch Uno S.A.C.',
      }),
    });
    expect(cust1Res.status).toBe(201);
    const customer1 = (await cust1Res.json()) as { id: string };

    const cust2Res = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '48141414',
        legalName: 'Cliente Batch Dos',
      }),
    });
    expect(cust2Res.status).toBe(201);
    const customer2 = (await cust2Res.json()) as { id: string };

    const sup1Res = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: makeValidRuc('2062424242'),
        legalName: 'Proveedor Batch S.A.C.',
      }),
    });
    expect(sup1Res.status).toBe(201);
    const supplier1 = (await sup1Res.json()) as { id: string };

    // 1. Create 2 credit sales for Customer 1 (PEN: 120.00 due in 5 days, 150.00 due in 15 days)
    const sale1Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer1.id,
        currency: 'PEN',
        amount: '120.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 5),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 5), amount: '120.00' }],
      }),
    });
    expect(sale1Res.status).toBe(201);
    const sale1 = (await sale1Res.json()) as {
      id: string;
      voucherNumber: string;
      obligations: Array<{ id: string }>;
    };

    const sale2Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer1.id,
        currency: 'PEN',
        amount: '150.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 15),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 15), amount: '150.00' }],
      }),
    });
    expect(sale2Res.status).toBe(201);
    const sale2 = (await sale2Res.json()) as {
      id: string;
      voucherNumber: string;
      obligations: Array<{ id: string }>;
    };

    // FIFO split batch collection: Yape 100 + Efectivo 100 (cashTendered 120 -> change 20) = S/ 200.00
    // Should settle sale1 (120.00) + partial sale2 (80.00, remaining 70.00)
    const batchKey1 = 'slice14-fifo-batch-1';
    const batchPayload1 = {
      kind: 'receivable',
      counterpartyId: customer1.id,
      currency: 'PEN',
      allocationMode: 'fifo',
      parts: [
        { method: 'yape', amount: '100.00', referenceNumber: 'YP-1401' },
        { method: '008', amount: '100.00' },
      ],
      cashTendered: '120.00',
      paymentDate: today,
      note: 'Cobro conjunto 2 boletas',
    };

    const batchRes1 = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': batchKey1,
      },
      body: JSON.stringify(batchPayload1),
    });
    expect(batchRes1.status).toBe(201);
    const batch1 = (await batchRes1.json()) as BatchPayApiResponse;

    expect(batch1.payments).toHaveLength(2);
    expect(batch1.payments[0]?.saleId).toBeNull();
    expect(batch1.payments[0]?.purchaseId).toBeNull();
    expect(batch1.payments[0]?.counterpartyId).toBe(customer1.id);
    expect(batch1.receipt.receiptNumber).toBe('RP-000001');
    expect(batch1.receipt.snapshot.voucherNumber).toBe('Varios comprobantes (2)');
    expect(batch1.receipt.snapshot.cashTendered).toBe('120.00');
    expect(batch1.receipt.snapshot.cashChange).toBe('20.00');
    expect(batch1.receipt.snapshot.remainingBalanceAfter).toBe('70.00');
    expect(batch1.receipt.snapshot.allocations).toHaveLength(2);
    expect(batch1.receipt.snapshot.allocations[0]?.voucherNumber).toBe(sale1.voucherNumber);
    expect(batch1.receipt.snapshot.allocations[0]?.allocatedAmount).toBe('120.00');
    expect(batch1.receipt.snapshot.allocations[1]?.voucherNumber).toBe(sale2.voucherNumber);
    expect(batch1.receipt.snapshot.allocations[1]?.allocatedAmount).toBe('80.00');
    expect(batch1.ledgerEntries).toHaveLength(2);
    expect(batch1.ledgerEntries[0]?.businessDate).toBe(today);

    // PDF endpoint works and returns valid %PDF-
    const pdfRes1 = await fetch(`${baseUrl}/api/v1/payment-receipts/${batch1.receipt.id}/pdf`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(pdfRes1.status).toBe(200);
    expect(pdfRes1.headers.get('content-type')).toContain('application/pdf');
    const pdfBytes1 = Buffer.from(await pdfRes1.arrayBuffer());
    expect(pdfBytes1.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Idempotent replay returns same receipt without duplicate rows
    const batchReplay1 = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': batchKey1,
      },
      body: JSON.stringify(batchPayload1),
    });
    expect(batchReplay1.status).toBe(201);
    const replayData1 = (await batchReplay1.json()) as BatchPayApiResponse;
    expect(replayData1.receipt.id).toBe(batch1.receipt.id);

    // GET /api/v1/payments?saleId=... matches the exact batch payment parts allocated to each sale
    const sale1PaymentsRes = await fetch(`${baseUrl}/api/v1/payments?saleId=${sale1.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(sale1PaymentsRes.status).toBe(200);
    const sale1Payments = (await sale1PaymentsRes.json()) as { items: Array<{ id: string }> };
    expect(sale1Payments.items.some((p) => p.id === batch1.payments[0]?.id)).toBe(true);
    expect(sale1Payments.items.some((p) => p.id === batch1.payments[1]?.id)).toBe(true);

    const sale2PaymentsRes = await fetch(`${baseUrl}/api/v1/payments?saleId=${sale2.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(sale2PaymentsRes.status).toBe(200);
    const sale2Payments = (await sale2PaymentsRes.json()) as { items: Array<{ id: string }> };
    expect(sale2Payments.items.some((p) => p.id === batch1.payments[1]?.id)).toBe(true);

    // Voiding sale1 or sale2 is blocked (409) while covered by settled batch payment
    const voidSale1Res = await fetch(`${baseUrl}/api/v1/sales/${sale1.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Intento anular con cobro múltiple' }),
    });
    expect(voidSale1Res.status).toBe(409);

    // Sales period report reflects collected PEN across both sales (120 + 80 = 200)
    const salesReportRes = await fetch(
      `${baseUrl}/api/v1/reports/sales-period?from=${today}&to=${today}`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(salesReportRes.status).toBe(200);
    const salesReport = (await salesReportRes.json()) as { collectedPen: string };
    expect(Number.parseFloat(salesReport.collectedPen)).toBeGreaterThanOrEqual(200);

    // 2. Manual multi-voucher payable payment across 2 credit purchases
    const pur1Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier1.id,
        voucherType: '01',
        series: 'F014',
        correlativo: 1,
        issueDate: yesterday,
        currency: 'PEN',
        amount: '300.00',
        includesIgv: true,
        hasCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 10),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 10), amount: '300.00' }],
      }),
    });
    expect(pur1Res.status).toBe(201);
    const pur1 = (await pur1Res.json()) as {
      purchase: { id: string };
      obligations: Array<{ id: string }>;
    };

    const pur2Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier1.id,
        voucherType: '01',
        series: 'F014',
        correlativo: 2,
        issueDate: today,
        currency: 'PEN',
        amount: '250.00',
        includesIgv: true,
        hasCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 20),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 20), amount: '250.00' }],
      }),
    });
    expect(pur2Res.status).toBe(201);
    const pur2 = (await pur2Res.json()) as {
      purchase: { id: string };
      obligations: Array<{ id: string }>;
    };

    const pur1ObId = pur1.obligations[0]?.id ?? '';
    const pur2ObId = pur2.obligations[0]?.id ?? '';

    const manualPayRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-manual-payable-1',
      },
      body: JSON.stringify({
        kind: 'payable',
        counterpartyId: supplier1.id,
        currency: 'PEN',
        allocationMode: 'manual',
        allocations: [
          { obligationId: pur1ObId, amount: '100.00' },
          { obligationId: pur2ObId, amount: '150.00' },
        ],
        parts: [{ method: '008', amount: '250.00' }],
        paymentDate: today,
      }),
    });
    expect(manualPayRes.status).toBe(201);
    const manualPay = (await manualPayRes.json()) as BatchPayApiResponse;
    expect(manualPay.receipt.receiptNumber).toBe('RP-000002');
    expect(manualPay.receipt.direction).toBe('out');
    expect(manualPay.obligations.find((o) => o.id === pur1ObId)?.remainingAmount).toBe('200.00');
    expect(manualPay.obligations.find((o) => o.id === pur2ObId)?.remainingAmount).toBe('100.00');

    // Purchase detail includes batch payment, and voiding purchase is blocked (409)
    const pur1DetailRes = await fetch(`${baseUrl}/api/v1/purchases/${pur1.purchase.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(pur1DetailRes.status).toBe(200);
    const pur1Detail = (await pur1DetailRes.json()) as { payments: Array<{ id: string }> };
    expect(pur1Detail.payments.some((p) => p.id === manualPay.payments[0]?.id)).toBe(true);

    const voidPur1Res = await fetch(`${baseUrl}/api/v1/purchases/${pur1.purchase.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Intento anular con pago múltiple' }),
    });
    expect(voidPur1Res.status).toBe(409);

    // 3. Ley 28194 Banking Law checks (total >= 2000 OR any included voucher >= 2000)
    const bigSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer2.id,
        currency: 'PEN',
        amount: '2200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 10),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 10), amount: '2200.00' }],
      }),
    });
    expect(bigSaleRes.status).toBe(201);
    await bigSaleRes.json();

    const smallSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer2.id,
        currency: 'PEN',
        amount: '300.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 10),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 10), amount: '300.00' }],
      }),
    });
    expect(smallSaleRes.status).toBe(201);
    const smallSale = (await smallSaleRes.json()) as {
      id: string;
      obligations: Array<{ id: string }>;
    };

    // Paying S/ 400.00 in cash across bigSale (2200) + smallSale (300) must fail 400 (bigSale >= 2000)
    const bankLawVoucherRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-banklaw-voucher',
      },
      body: JSON.stringify({
        kind: 'receivable',
        counterpartyId: customer2.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        parts: [{ method: '008', amount: '400.00' }],
      }),
    });
    expect(bankLawVoucherRes.status).toBe(400);

    // Two medium sales of customer1 (1200 + 1200 = 2400) -> total payment 2100 in cash rejected 400
    const med1Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer1.id,
        currency: 'PEN',
        amount: '1200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 20),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 20), amount: '1200.00' }],
      }),
    });
    expect(med1Res.status).toBe(201);
    const med1 = (await med1Res.json()) as { obligations: Array<{ id: string }> };

    const med2Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer1.id,
        currency: 'PEN',
        amount: '1200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 21),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 21), amount: '1200.00' }],
      }),
    });
    expect(med2Res.status).toBe(201);
    const med2 = (await med2Res.json()) as { obligations: Array<{ id: string }> };

    const bankLawTotalRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-banklaw-total',
      },
      body: JSON.stringify({
        kind: 'receivable',
        counterpartyId: customer1.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        obligationIds: [med1.obligations[0]?.id, med2.obligations[0]?.id],
        parts: [{ method: '008', amount: '2100.00' }],
      }),
    });
    expect(bankLawTotalRes.status).toBe(400);

    // 4. Cross-counterparty and cross-currency rejection at API
    const usdSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer1.id,
        currency: 'USD',
        exchangeRate: '3.7500',
        amount: '100.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 10),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 10), amount: '100.00' }],
      }),
    });
    expect(usdSaleRes.status).toBe(201);
    const usdSale = (await usdSaleRes.json()) as { obligations: Array<{ id: string }> };

    const crossCurrencyRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-cross-currency',
      },
      body: JSON.stringify({
        kind: 'receivable',
        counterpartyId: customer1.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        obligationIds: [usdSale.obligations[0]?.id],
        parts: [{ method: 'yape', amount: '50.00', referenceNumber: 'BAD' }],
      }),
    });
    expect(crossCurrencyRes.status).toBe(400);

    const crossCounterpartyRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-cross-cp',
      },
      body: JSON.stringify({
        kind: 'receivable',
        counterpartyId: customer1.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        obligationIds: [smallSale.obligations[0]?.id],
        parts: [{ method: '008', amount: '50.00' }],
      }),
    });
    expect(crossCounterpartyRes.status).toBe(400);

    // 5. Reverse one of batch1's payments -> restores affected obligation(s) and voids RP-000001
    const revPaymentId = batch1.payments[0]?.id ?? '';
    const revRes = await fetch(`${baseUrl}/api/v1/payments/${revPaymentId}/reverse`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-rev-1',
      },
      body: JSON.stringify({ reason: 'Anular cobro múltiple' }),
    });
    expect(revRes.status).toBe(200);

    const voidedReceiptRes = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${batch1.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(voidedReceiptRes.status).toBe(200);
    const voidedReceipt = (await voidedReceiptRes.json()) as {
      status: string;
      voidedReason: string;
    };
    expect(voidedReceipt.status).toBe('voided');
    expect(voidedReceipt.voidedReason).toBe('Anular cobro múltiple');

    // 6. RBAC checks: seller, cashier, accountant
    const accBatchRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-acc-forbidden',
      },
      body: JSON.stringify({
        kind: 'receivable',
        counterpartyId: customer1.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        parts: [{ method: '008', amount: '10.00' }],
      }),
    });
    expect(accBatchRes.status).toBe(403);

    const sellerPayableRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-seller-payable-forbidden',
      },
      body: JSON.stringify({
        kind: 'payable',
        counterpartyId: supplier1.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        parts: [{ method: '008', amount: '10.00' }],
      }),
    });
    expect(sellerPayableRes.status).toBe(403);

    const cashierBankPayableRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-cashier-bank-forbidden',
      },
      body: JSON.stringify({
        kind: 'payable',
        counterpartyId: supplier1.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        parts: [{ method: 'yape', amount: '10.00', referenceNumber: 'YP-FORBIDDEN' }],
      }),
    });
    expect(cashierBankPayableRes.status).toBe(403);

    // Seller creates 2 own credit sales and collects them in a batch -> allowed + can read own batch receipt
    const sSale1Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer2.id,
        currency: 'PEN',
        amount: '60.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 5),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 5), amount: '60.00' }],
      }),
    });
    expect(sSale1Res.status).toBe(201);
    const sSale1 = (await sSale1Res.json()) as { obligations: Array<{ id: string }> };

    const sSale2Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer2.id,
        currency: 'PEN',
        amount: '40.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: shiftIsoDate(today, 6),
        installmentCount: 1,
        installments: [{ dueDate: shiftIsoDate(today, 6), amount: '40.00' }],
      }),
    });
    expect(sSale2Res.status).toBe(201);
    const sSale2 = (await sSale2Res.json()) as { obligations: Array<{ id: string }> };

    const sellerBatchRes = await fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'slice14-seller-batch-1',
      },
      body: JSON.stringify({
        kind: 'receivable',
        counterpartyId: customer2.id,
        currency: 'PEN',
        allocationMode: 'fifo',
        obligationIds: [sSale1.obligations[0]?.id, sSale2.obligations[0]?.id],
        parts: [{ method: '008', amount: '100.00' }],
      }),
    });
    expect(sellerBatchRes.status).toBe(201);
    const sellerBatch = (await sellerBatchRes.json()) as BatchPayApiResponse;

    const sellerGetOwnReceipt = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${sellerBatch.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(sellerGetOwnReceipt.status).toBe(200);

    // 7. DB Trigger enforcement (cross-counterparty allocation & counterparty_id immutability) + 2-org RLS
    const orgBReceiptRes = await fetch(
      `${baseUrl}/api/v1/payment-receipts/${sellerBatch.receipt.id}`,
      { headers: { Authorization: `Bearer ${tokenAdminB}` } },
    );
    expect(orgBReceiptRes.status).toBe(404);

    const { pool: rlsPool, db: rlsDb } = createDb(appUserUrl);
    try {
      const sellerBatchPayId = sellerBatch.payments[0]?.id ?? '';
      const customer1ObId = med1.obligations[0]?.id ?? '';

      // Trigger blocks allocating customer2 batch payment to customer1 obligation
      await expect(
        withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx.insert(paymentAllocations).values({
            organizationId: seed.orgA.id,
            paymentId: sellerBatchPayId,
            obligationId: customer1ObId,
            allocatedAmount: '10.00',
          }),
        ),
      ).rejects.toThrow();

      // Trigger blocks mutating counterparty_id on payments and payment_receipts
      await expect(
        withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx
            .update(payments)
            .set({ counterpartyId: customer1.id })
            .where(eq(payments.id, sellerBatchPayId)),
        ),
      ).rejects.toThrow();

      await expect(
        withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx
            .update(paymentReceipts)
            .set({ counterpartyId: customer1.id })
            .where(eq(paymentReceipts.id, sellerBatch.receipt.id)),
        ),
      ).rejects.toThrow();

      const orgALedger = await withOrganization(rlsDb, seed.orgA.id, async (tx) =>
        tx
          .select({ id: ledgerEntries.id })
          .from(ledgerEntries)
          .where(eq(ledgerEntries.sourcePaymentId, sellerBatchPayId)),
      );
      expect(orgALedger).toHaveLength(1);

      const orgBReceipts = await withOrganization(rlsDb, seed.orgB.id, async (tx) =>
        tx.select({ id: paymentReceipts.id }).from(paymentReceipts),
      );
      expect(orgBReceipts).toHaveLength(0);

      // Trigger blocks allocating a USD payment to a PEN sale obligation (currency mismatch 23514)
      const [usdPayment] = await withOrganization(rlsDb, seed.orgA.id, async (tx) =>
        tx
          .insert(payments)
          .values({
            organizationId: seed.orgA.id,
            direction: 'in',
            kind: 'sale',
            saleId: null,
            purchaseId: null,
            counterpartyId: customer1.id,
            accountId: usdBank.id,
            method: '003',
            amount: '10.00',
            currency: 'USD',
            exchangeRate: '3.7500',
            paymentDate: today,
            status: 'settled',
            idempotencyKey: 'slice14-cross-currency-trigger-test',
            createdBy: seed.users.adminA.id,
          })
          .returning({ id: payments.id }),
      );
      let crossCurrencyError: unknown = null;
      try {
        await withOrganization(rlsDb, seed.orgA.id, async (tx) =>
          tx.insert(paymentAllocations).values({
            organizationId: seed.orgA.id,
            paymentId: usdPayment?.id ?? '',
            obligationId: customer1ObId,
            allocatedAmount: '10.00',
          }),
        );
      } catch (err) {
        crossCurrencyError = err;
      }
      expect(crossCurrencyError).toBeTruthy();
      const pgCause = (crossCurrencyError as { cause?: { code?: string; message?: string } })
        ?.cause;
      expect(pgCause?.code).toBe('23514');
      expect(pgCause?.message).toMatch(/currency.*does not match/i);
    } finally {
      await rlsPool.end();
    }
  });
});
