import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createDb,
  ledgerEntries,
  paymentObligations,
  payments,
  purchases,
  taxRates,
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

describe('Slice 07 integration: Compras + series libres por proveedor + duplicado/huecos + pago salida + CASL + RLS + CHECK', () => {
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

  it('registers purchase with IGV snapshot, pays outgoing with Idempotency-Key, detects gaps, blocks same-supplier duplicates, allows second supplier', async () => {
    // 1. Setup accounts in Org A (Cash Box S/ 1000 + Bank S/ 5000) and Org B (Cash Box S/ 1000)
    const cashAccRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Chica',
        currency: 'PEN',
        openingBalance: '1000.00',
      }),
    });
    expect(cashAccRes.status).toBe(201);
    const cashAccA = (await cashAccRes.json()) as { id: string };

    const bankAccRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP Soles',
        bankName: 'BCP',
        currency: 'PEN',
        openingBalance: '5000.00',
      }),
    });
    expect(bankAccRes.status).toBe(201);
    const bankAccA = (await bankAccRes.json()) as { id: string };

    const cashAccBRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Org B',
        currency: 'PEN',
        openingBalance: '1000.00',
      }),
    });
    expect(cashAccBRes.status).toBe(201);

    // 2. Setup two suppliers in Org A + one supplier in Org B
    const supARes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: makeValidRuc('2051112223'),
        legalName: 'Distribuidora Norte S.A.C.',
        paymentTermsDays: 15,
      }),
    });
    expect(supARes.status).toBe(201);
    const supplierA = (await supARes.json()) as { id: string };

    const supBRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: makeValidRuc('2054445556'),
        legalName: 'Mayorista Sur E.I.R.L.',
        paymentTermsDays: 0,
      }),
    });
    expect(supBRes.status).toBe(201);
    const supplierB = (await supBRes.json()) as { id: string };

    const supOrgBRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: makeValidRuc('2057778889'),
        legalName: 'Proveedor Luna S.A.C.',
      }),
    });
    expect(supOrgBRes.status).toBe(201);

    // 3. Create F001-45 for Supplier A (S/ 236.00, isCreditFiscal=true) as Cash (pending), ignoring supplier.paymentTermsDays
    const create1Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'f001',
        correlativo: 45,
        amount: '236.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'cash',
      }),
    });
    expect(create1Res.status).toBe(201);
    const created1 = (await create1Res.json()) as {
      purchase: {
        id: string;
        voucherNumber: string;
        issueDate: string;
        subtotal: string;
        igvAmount: string;
        igvRate: string;
        total: string;
        isCreditFiscal: boolean;
        paymentCondition: string;
        paymentStatus: string;
        paidAmount: string;
      };
      obligations: Array<{ kind: string; status: string; dueDate: string; expectedAmount: string }>;
      warnings: Array<{ code: string; message: string }>;
    };

    expect(created1.purchase.voucherNumber).toBe('F001-00000045');
    expect(created1.purchase.subtotal).toBe('200.00');
    expect(created1.purchase.igvAmount).toBe('36.00');
    expect(created1.purchase.igvRate).toBe('0.1800');
    expect(created1.purchase.total).toBe('236.00');
    expect(created1.purchase.isCreditFiscal).toBe(true);
    expect(created1.purchase.paymentCondition).toBe('cash');
    expect(created1.purchase.paymentStatus).toBe('pending');
    expect(created1.obligations).toHaveLength(1);
    expect(created1.obligations[0]?.kind).toBe('payable');
    expect(created1.obligations[0]?.status).toBe('pending');
    // Supplier A has paymentTermsDays: 15, which is ignored: cash dueDate equals issueDate
    expect(created1.obligations[0]?.dueDate).toBe(created1.purchase.issueDate);

    // Explicitly pay F001-45 via button endpoint /pay + idempotent replay
    const key1 = 'idem-slice07-pur-1';
    const pay1Body = {
      method: '003',
      accountId: bankAccA.id,
      referenceNumber: 'OP-99881',
    };
    const pay1Res = await fetch(`${baseUrl}/api/v1/purchases/${created1.purchase.id}/pay`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': key1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(pay1Body),
    });
    expect(pay1Res.status).toBe(201);
    const paid1 = (await pay1Res.json()) as {
      purchase: { id: string; paymentStatus: string; paidAmount: string };
      obligation: { status: string };
      payment: { id: string; direction: string; kind: string; purchaseId: string };
      ledgerEntry: { id: string; direction: string; amount: string; accountId: string };
    };
    expect(paid1.purchase.paymentStatus).toBe('paid');
    expect(paid1.obligation.status).toBe('settled');
    expect(paid1.payment.direction).toBe('out');
    expect(paid1.payment.kind).toBe('purchase');
    expect(paid1.payment.purchaseId).toBe(created1.purchase.id);
    expect(paid1.ledgerEntry.direction).toBe('out');
    expect(paid1.ledgerEntry.accountId).toBe(bankAccA.id);
    expect(paid1.ledgerEntry.amount).toBe('236.00');

    // Replay with same Idempotency-Key returns exact same payment/ledgerEntry without duplicating
    const replayRes = await fetch(`${baseUrl}/api/v1/purchases/${created1.purchase.id}/pay`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': key1,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(pay1Body),
    });
    expect(replayRes.status).toBe(201);
    const replayed = (await replayRes.json()) as typeof paid1;
    expect(replayed.purchase.id).toBe(created1.purchase.id);
    expect(replayed.payment.id).toBe(paid1.payment.id);
    expect(replayed.ledgerEntry.id).toBe(paid1.ledgerEntry.id);

    // Verify Bank balance discounted from 5000.00 to 4764.00
    const accAfter1Res = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(accAfter1Res.status).toBe(200);
    const accAfter1 = (await accAfter1Res.json()) as {
      items: Array<{ id: string; balance: string }>;
    };
    const bankAfter1 = accAfter1.items.find((a) => a.id === bankAccA.id);
    expect(bankAfter1?.balance).toBe('4764.00');

    // 4. Verify supplier purchase-series autocomplete returns F001
    const seriesRes = await fetch(`${baseUrl}/api/v1/suppliers/${supplierA.id}/purchase-series`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(seriesRes.status).toBe(200);
    const seriesJson = (await seriesRes.json()) as {
      items: Array<{ series: string; lastCorrelativo: number; usageCount: number }>;
    };
    expect(seriesJson.items).toHaveLength(1);
    expect(seriesJson.items[0]?.series).toBe('F001');
    expect(seriesJson.items[0]?.lastCorrelativo).toBe(45);

    // 5. Load F001-47 for Supplier A -> non-blocking gap warning "De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?"
    const checkGapRes = await fetch(
      `${baseUrl}/api/v1/purchases/check-number?supplierId=${supplierA.id}&voucherType=01&series=F001&correlativo=47`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(checkGapRes.status).toBe(200);
    const checkGap = (await checkGapRes.json()) as {
      isDuplicate: boolean;
      warnings: Array<{ code: string; message: string }>;
    };
    expect(checkGap.isDuplicate).toBe(false);
    expect(checkGap.warnings[0]?.message).toBe(
      'De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?',
    );

    const create2Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'F001',
        correlativo: 47,
        amount: '118.00',
        includesIgv: true,
        isCreditFiscal: true,
      }),
    });
    expect(create2Res.status).toBe(201);
    const created2 = (await create2Res.json()) as {
      purchase: { id: string; paymentStatus: string; remainingAmount: string };
      warnings: Array<{ code: string; message: string }>;
    };
    expect(created2.warnings[0]?.message).toBe(
      'De este proveedor tienes F001-45 y F001-47. ¿Falta la 46?',
    );
    expect(created2.purchase.paymentStatus).toBe('pending');
    expect(created2.purchase.remainingAmount).toBe('118.00');

    // 6. Attempt duplicate F001-45 for SAME Supplier A -> hard block 409
    const checkDupRes = await fetch(
      `${baseUrl}/api/v1/purchases/check-number?supplierId=${supplierA.id}&voucherType=01&series=F001&correlativo=45`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(checkDupRes.status).toBe(200);
    const checkDup = (await checkDupRes.json()) as {
      isDuplicate: boolean;
      blockingError: string | null;
    };
    expect(checkDup.isDuplicate).toBe(true);
    expect(checkDup.blockingError).toBe(
      'Ya tienes cargada la factura F001-00000045 de este proveedor.',
    );

    const dupCreateRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'F001',
        correlativo: 45,
        amount: '236.00',
        includesIgv: true,
        isCreditFiscal: true,
      }),
    });
    expect(dupCreateRes.status).toBe(409);
    const dupProblem = (await dupCreateRes.json()) as { detail: string };
    expect(dupProblem.detail).toBe('Ya tienes cargada la factura F001-00000045 de este proveedor.');

    // 7. Load F001-45 for SECOND Supplier B -> allowed without conflict (201) + free series E001
    const supBCreateRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierB.id,
        voucherType: '01',
        series: 'F001',
        correlativo: 45,
        amount: '236.00',
        includesIgv: true,
        isCreditFiscal: false,
      }),
    });
    expect(supBCreateRes.status).toBe(201);

    const freeSeriesRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierB.id,
        voucherType: '01',
        series: 'E001',
        correlativo: 12,
        amount: '118.00',
        includesIgv: true,
        isCreditFiscal: true,
      }),
    });
    expect(freeSeriesRes.status).toBe(201);
    const freeSeries = (await freeSeriesRes.json()) as { purchase: { id: string } };

    const freeSeriesPayRes = await fetch(
      `${baseUrl}/api/v1/purchases/${freeSeries.purchase.id}/pay`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenCashierA}`,
          'Idempotency-Key': 'idem-cashier-free-series',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          method: '008',
          accountId: cashAccA.id,
        }),
      },
    );
    expect(freeSeriesPayRes.status).toBe(201);

    // 8. Banking law enforcement on outgoing payment (>= S/ 2,000 blocks cash 008, allows bank transfer 003)
    const highPurchaseRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierB.id,
        voucherType: '01',
        series: 'EB01',
        correlativo: 5,
        amount: '2500.00',
        includesIgv: true,
        isCreditFiscal: true,
      }),
    });
    expect(highPurchaseRes.status).toBe(201);
    const highPurchase = (await highPurchaseRes.json()) as { purchase: { id: string } };

    const cashBlockedRes = await fetch(
      `${baseUrl}/api/v1/purchases/${highPurchase.purchase.id}/pay`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Idempotency-Key': 'idem-high-cash-blocked',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          method: '008',
          accountId: cashAccA.id,
        }),
      },
    );
    expect(cashBlockedRes.status).toBe(400);

    const bankAllowedRes = await fetch(
      `${baseUrl}/api/v1/purchases/${highPurchase.purchase.id}/pay`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Idempotency-Key': 'idem-high-bank-ok',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          method: '003',
          accountId: bankAccA.id,
          referenceNumber: 'TRF-2500',
        }),
      },
    );
    expect(bankAllowedRes.status).toBe(201);

    // 9. Void purchase automatically reverses settled payments and restores account balance
    const voidRes = await fetch(`${baseUrl}/api/v1/purchases/${highPurchase.purchase.id}/void`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'Anulada por nota de reemplazo' }),
    });
    expect(voidRes.status).toBe(200);
    const voidedJson = (await voidRes.json()) as {
      reversedPaymentCount: number;
      purchase: { status: string; paymentStatus: string };
    };
    expect(voidedJson.reversedPaymentCount).toBe(1);
    expect(voidedJson.purchase.status).toBe('voided');
    expect(voidedJson.purchase.paymentStatus).toBe('voided');

    // Bank balance should still be 4764.00 (2500 out + 2500 reversed in)
    const accAfterVoidRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    const accAfterVoid = (await accAfterVoidRes.json()) as {
      items: Array<{ id: string; balance: string }>;
    };
    expect(accAfterVoid.items.find((a) => a.id === bankAccA.id)?.balance).toBe('4764.00');

    // 9b. Credit purchase (2 installments + creditDueDate) + FIFO partial payment across cuotas
    const todayLima = businessDate();
    const [yy, mm, dd] = todayLima.split('-').map(Number);
    const duePlus10 = new Date(Date.UTC(yy ?? 2026, (mm ?? 1) - 1, (dd ?? 1) + 10))
      .toISOString()
      .slice(0, 10);
    const creditPurchaseRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierB.id,
        voucherType: '01',
        series: 'F001',
        correlativo: 90,
        issueDate: todayLima,
        amount: '200.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: duePlus10,
        installmentCount: 2,
      }),
    });
    expect(creditPurchaseRes.status).toBe(201);
    const creditPur = (await creditPurchaseRes.json()) as {
      purchase: {
        id: string;
        paymentCondition: string;
        creditDueDate: string | null;
        installmentCount: number;
      };
      obligations: Array<{ dueDate: string; expectedAmount: string }>;
    };
    expect(creditPur.purchase.paymentCondition).toBe('credit');
    expect(creditPur.purchase.creditDueDate).toBe(duePlus10);
    expect(creditPur.purchase.installmentCount).toBe(2);
    expect(creditPur.obligations).toHaveLength(2);
    expect(creditPur.obligations[1]?.dueDate).toBe(duePlus10);

    const fifoPurPayRes = await fetch(`${baseUrl}/api/v1/purchases/${creditPur.purchase.id}/pay`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'idem-credit-pur-fifo-150',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        method: '008',
        accountId: cashAccA.id,
        amount: '150.00',
      }),
    });
    expect(fifoPurPayRes.status).toBe(201);

    const creditDetailRes = await fetch(`${baseUrl}/api/v1/purchases/${creditPur.purchase.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(creditDetailRes.status).toBe(200);
    const creditDetail = (await creditDetailRes.json()) as {
      paymentStatus: string;
      paidAmount: string;
      remainingAmount: string;
      obligations: Array<{ status: string; settledAmount: string; remainingAmount: string }>;
    };
    expect(creditDetail.paymentStatus).toBe('partial');
    expect(creditDetail.paidAmount).toBe('150.00');
    expect(creditDetail.remainingAmount).toBe('50.00');
    expect(creditDetail.obligations[0]?.status).toBe('settled');
    expect(creditDetail.obligations[0]?.settledAmount).toBe('100.00');
    expect(creditDetail.obligations[1]?.status).toBe('partial');
    expect(creditDetail.obligations[1]?.settledAmount).toBe('50.00');
    expect(creditDetail.obligations[1]?.remainingAmount).toBe('50.00');

    // 10. CASL enforcement:
    // Seller denied everywhere in purchases and outgoing payments
    const sellerListRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerListRes.status).toBe(403);

    const sellerOutPaymentsRes = await fetch(`${baseUrl}/api/v1/payments?direction=out`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerOutPaymentsRes.status).toBe(403);

    // Accountant read-only
    const accReadRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accReadRes.status).toBe(200);

    const accCreateRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: 'F001',
        correlativo: 99,
        amount: '100.00',
      }),
    });
    expect(accCreateRes.status).toBe(403);

    // Cashier cannot void purchases or debit bank accounts
    const cashierVoidRes = await fetch(`${baseUrl}/api/v1/purchases/${created2.purchase.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenCashierA}` },
    });
    expect(cashierVoidRes.status).toBe(403);

    const cashierBankPayRes = await fetch(
      `${baseUrl}/api/v1/purchases/${created2.purchase.id}/pay`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenCashierA}`,
          'Idempotency-Key': 'idem-cashier-bank-denied',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          method: '003',
          accountId: bankAccA.id,
          referenceNumber: 'NOPE',
        }),
      },
    );
    expect(cashierBankPayRes.status).toBe(403);

    // 11. RLS multi-org isolation: Org B cannot see or touch Org A purchases or supplier series
    const orgBListRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBListRes.status).toBe(200);
    const orgBList = (await orgBListRes.json()) as { items: Array<{ id: string }> };
    expect(orgBList.items).toHaveLength(0);

    const orgBGetRes = await fetch(`${baseUrl}/api/v1/purchases/${created1.purchase.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBGetRes.status).toBe(404);

    const orgBSeriesRes = await fetch(
      `${baseUrl}/api/v1/suppliers/${supplierA.id}/purchase-series`,
      { headers: { Authorization: `Bearer ${tokenAdminB}` } },
    );
    expect(orgBSeriesRes.status).toBe(404);

    // 12. Historical IGV rate snapshot check (if a historical 16% rate existed in 2010)
    const { pool, db } = createDb(appUserUrl);
    try {
      // Direct DB check: verify CHECK constraint & UNIQUE constraint & no DELETE permission for app_user
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(purchases).values({
            organizationId: seed.orgA.id,
            internalNumber: 9901,
            supplierId: supplierA.id,
            voucherType: '01',
            series: 'F099',
            correlativo: 1,
            issueDate: '2026-12-01',
            currency: 'PEN',
            subtotal: '100.00',
            igvRate: '0.1800',
            igvAmount: '18.00',
            total: '125.00',
            createdBy: seed.users.adminA.id,
          });
        }),
      ).rejects.toThrow();

      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(purchases);
        }),
      ).rejects.toThrow();

      // Verify RLS directly via app_user context for Org B returns 0 rows of Org A
      const orgBDirectRows = await withOrganization(db, seed.orgB.id, async (tx) => {
        return tx.select().from(purchases).where(eq(purchases.organizationId, seed.orgA.id));
      });
      expect(orgBDirectRows).toHaveLength(0);

      // Verify ledgerEntries and paymentObligations rows exist as expected
      const orgALedgerOut = await withOrganization(db, seed.orgA.id, async (tx) => {
        return tx.select().from(ledgerEntries).where(eq(ledgerEntries.direction, 'out'));
      });
      expect(orgALedgerOut.length).toBeGreaterThanOrEqual(3);

      const orgAPayables = await withOrganization(db, seed.orgA.id, async (tx) => {
        return tx.select().from(paymentObligations).where(eq(paymentObligations.kind, 'payable'));
      });
      expect(orgAPayables.length).toBeGreaterThanOrEqual(5);

      const orgAPurchasePayments = await withOrganization(db, seed.orgA.id, async (tx) => {
        return tx.select().from(payments).where(eq(payments.kind, 'purchase'));
      });
      expect(orgAPurchasePayments.length).toBeGreaterThanOrEqual(3);
    } finally {
      await pool.end();
    }

    // Verify historical IGV snapshot works via taxRates table (insert 0.1000 rate for 2010 in adminUrl)
    const { pool: adminPool, db: adminDb } = createDb(adminUrl);
    try {
      await adminDb.insert(taxRates).values({
        organizationId: seed.orgA.id,
        kind: 'igv',
        rate: '0.1000',
        validFrom: '2010-01-01',
        validTo: '2010-12-31',
        legalReference: 'Test historical rate 10%',
        createdBy: seed.users.adminA.id,
      });
    } finally {
      await adminPool.end();
    }

    const histRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        supplierId: supplierA.id,
        voucherType: '01',
        series: '0001',
        correlativo: 10,
        issueDate: '2010-06-15',
        amount: '110.00',
        includesIgv: true,
        isCreditFiscal: true,
      }),
    });
    expect(histRes.status).toBe(201);
    const histJson = (await histRes.json()) as {
      purchase: { igvRate: string; subtotal: string; igvAmount: string; total: string };
    };
    expect(histJson.purchase.igvRate).toBe('0.1000');
    expect(histJson.purchase.subtotal).toBe('100.00');
    expect(histJson.purchase.igvAmount).toBe('10.00');
    expect(histJson.purchase.total).toBe('110.00');

    // Optional Idempotency-Key replay and 409 conflict detection on POST /purchases
    const idemPurchasePayload = {
      supplierId: supplierA.id,
      voucherType: '01',
      series: 'F099',
      correlativo: 77,
      amount: '118.00',
      includesIgv: true,
      isCreditFiscal: true,
    };
    const purFirstRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'purchase-idem-test-1',
      },
      body: JSON.stringify(idemPurchasePayload),
    });
    expect(purFirstRes.status).toBe(201);
    const purFirst = (await purFirstRes.json()) as { purchase: { id: string } };

    const purReplayRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'purchase-idem-test-1',
      },
      body: JSON.stringify(idemPurchasePayload),
    });
    expect(purReplayRes.status).toBe(201);
    const purReplay = (await purReplayRes.json()) as { purchase: { id: string } };
    expect(purReplay.purchase.id).toBe(purFirst.purchase.id);

    const purConflictRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'purchase-idem-test-1',
      },
      body: JSON.stringify({ ...idemPurchasePayload, amount: '236.00' }),
    });
    expect(purConflictRes.status).toBe(409);
  });
});
