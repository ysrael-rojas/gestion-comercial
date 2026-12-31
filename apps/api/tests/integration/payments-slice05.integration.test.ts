import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createDb,
  ledgerEntries,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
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

describe('Slice 05 integration: Cobrar en 3 toques, bancarización, idempotencia, reversión, triggers y RLS', () => {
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

  it('handles payment method config, 3-tap atomic collect, idempotency, banking law, partial payments, reversal, DB triggers and 2-org RLS', async () => {
    // 1. Setup accounts (Caja, Yape, BCP) and auto series (B001, F001) in Org A
    const createCashBox = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja principal',
        currency: 'PEN',
        openingBalance: '100.00',
      }),
    });
    expect(createCashBox.status).toBe(201);
    const cashBox = (await createCashBox.json()) as { id: string };

    const createYapeWallet = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'wallet',
        name: 'Yape',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(createYapeWallet.status).toBe(201);
    const yapeWallet = (await createYapeWallet.json()) as { id: string };

    const createBank = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP Soles',
        bankName: 'BCP',
        currency: 'PEN',
        openingBalance: '500.00',
      }),
    });
    expect(createBank.status).toBe(201);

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

    const createF001 = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F001',
        numberingMode: 'auto',
        isDefault: true,
      }),
    });
    expect(createF001.status).toBe(201);

    // 2. Payment methods config: Seller can read, only Admin can PUT; order Yape first + requiresReference + labelOverride
    const sellerGetMethods = await fetch(`${baseUrl}/api/v1/config/payment-methods`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerGetMethods.status).toBe(200);
    const initialMethods = (await sellerGetMethods.json()) as {
      items: Array<{ method: string; displayOrder: number; isEnabled: boolean }>;
      thresholds: {
        bankingLawPen: { amount: string } | null;
        unidentifiedBoletaPen: { amount: string } | null;
      };
    };
    expect(initialMethods.thresholds.bankingLawPen?.amount).toBe('2000.00');
    expect(initialMethods.thresholds.unidentifiedBoletaPen?.amount).toBe('700.00');

    const sellerPutDenied = await fetch(`${baseUrl}/api/v1/config/payment-methods`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ method: 'yape', isEnabled: true, displayOrder: 1, requiresReference: true }],
      }),
    });
    expect(sellerPutDenied.status).toBe(403);

    const fiadoEnableRejected = await fetch(`${baseUrl}/api/v1/config/payment-methods`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ method: '013', isEnabled: true, displayOrder: 11, requiresReference: false }],
      }),
    });
    expect(fiadoEnableRejected.status).toBe(400);

    const adminPutMethods = await fetch(`${baseUrl}/api/v1/config/payment-methods`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            method: 'yape',
            isEnabled: true,
            displayOrder: 1,
            requiresReference: true,
            labelOverride: 'Yape Bodega',
          },
          {
            method: '008',
            isEnabled: true,
            displayOrder: 2,
            requiresReference: false,
            labelOverride: null,
          },
          {
            method: 'plin',
            isEnabled: true,
            displayOrder: 3,
            requiresReference: false,
            labelOverride: null,
          },
          {
            method: '005',
            isEnabled: true,
            displayOrder: 4,
            requiresReference: true,
            labelOverride: null,
          },
          {
            method: '003',
            isEnabled: true,
            displayOrder: 5,
            requiresReference: true,
            labelOverride: null,
          },
        ],
        reason: 'Ordenar Yape primero',
      }),
    });
    expect(adminPutMethods.status).toBe(200);
    const updatedMethods = (await adminPutMethods.json()) as {
      items: Array<{
        method: string;
        effectiveLabel: string;
        displayOrder: number;
        requiresReference: boolean;
      }>;
    };
    expect(updatedMethods.items[0]?.method).toBe('yape');
    expect(updatedMethods.items[0]?.effectiveLabel).toBe('Yape Bodega');
    expect(updatedMethods.items[0]?.requiresReference).toBe(true);

    // 3. Payment validations: missing Idempotency-Key, missing referenceNumber when required
    const cpListRes = await fetch(`${baseUrl}/api/v1/counterparties?role=customer`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(cpListRes.status).toBe(200);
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

    // Emit Cash sale S/ 118.00 (Sin identificar -> Boleta B001-00000001)
    const emitSale1Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificar.id,
        currency: 'PEN',
        amount: '118.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(emitSale1Res.status).toBe(201);
    const sale1 = (await emitSale1Res.json()) as {
      id: string;
      voucherType: string;
      voucherNumber: string;
      subtotal: string;
      igvAmount: string;
      total: string;
    };
    expect(sale1.voucherType).toBe('03');
    expect(sale1.voucherNumber).toBe('B001-00000001');
    expect(sale1.subtotal).toBe('100.00');
    expect(sale1.igvAmount).toBe('18.00');

    const missingKeyRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ saleId: sale1.id, amount: '118.00', method: '008' }),
    });
    expect(missingKeyRes.status).toBe(400);

    const missingRefRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'collect-missing-ref-1',
      },
      body: JSON.stringify({ saleId: sale1.id, amount: '118.00', method: 'yape' }),
    });
    expect(missingRefRes.status).toBe(400);

    // 4. Seller collects S/ 118.00 in Yape via explicit payment button endpoint + idempotent replay
    const collectKey1 = 'collect-seller-yape-118';
    const collectBody1 = {
      saleId: sale1.id,
      amount: '118.00',
      method: 'yape',
      referenceNumber: 'OP-778899',
    };

    const collectRes1 = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': collectKey1,
      },
      body: JSON.stringify(collectBody1),
    });
    expect(collectRes1.status).toBe(201);
    const collected1Pay = (await collectRes1.json()) as {
      obligation: { id: string; status: string; settledAmount: string; remainingAmount: string };
      payment: {
        id: string;
        method: string;
        methodLabel: string;
        accountId: string;
        status: string;
        amount: string;
      };
      allocation: { id: string; allocatedAmount: string };
      ledgerEntry: { id: string; direction: string; sourceType: string; amount: string };
    };
    const collected1 = { ...collected1Pay, sale: sale1 };
    expect(collected1.obligation.status).toBe('settled');
    expect(collected1.payment.method).toBe('yape');
    expect(collected1.payment.methodLabel).toBe('Yape Bodega');
    expect(collected1.payment.accountId).toBe(yapeWallet.id);
    expect(collected1.ledgerEntry.direction).toBe('in');
    expect(collected1.ledgerEntry.sourceType).toBe('payment');

    // Replay same Idempotency-Key -> exact same IDs, no duplicate ledger entry
    const replayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': collectKey1,
      },
      body: JSON.stringify(collectBody1),
    });
    expect(replayRes.status).toBe(201);
    const replayed1 = (await replayRes.json()) as typeof collected1Pay;
    expect(replayed1.payment.id).toBe(collected1.payment.id);

    // Reusing same Idempotency-Key with different payload -> 409 Conflict
    const conflictReplayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': collectKey1,
      },
      body: JSON.stringify({ saleId: sale1.id, amount: '50.00', method: '008' }),
    });
    expect(conflictReplayRes.status).toBe(409);

    // 5. Banking law & unidentified boleta server validation
    const unidentifiedBlockedRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificar.id,
        currency: 'PEN',
        amount: '800.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(unidentifiedBlockedRes.status).toBe(400);

    const custLuisRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '41234567',
        legalName: 'Luis Torres',
      }),
    });
    expect(custLuisRes.status).toBe(201);
    const custLuis = (await custLuisRes.json()) as { id: string };

    const highSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custLuis.id,
        currency: 'PEN',
        amount: '2500.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(highSaleRes.status).toBe(201);
    const highSale = (await highSaleRes.json()) as { id: string };

    const bankingBlockedRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'collect-cash-2500',
      },
      body: JSON.stringify({
        saleId: highSale.id,
        amount: '2500.00',
        method: '008',
      }),
    });
    expect(bankingBlockedRes.status).toBe(400);

    // Emit with RUC customer -> resolves Factura F001-00000001 & collect into Caja
    const rucCustomer = makeValidRuc('2060123456');
    const custRucRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenCashierA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: rucCustomer,
        legalName: 'Distribuidora Norte S.A.C.',
      }),
    });
    expect(custRucRes.status).toBe(201);
    const custRuc = (await custRucRes.json()) as { id: string };

    const facturaRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenCashierA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '01',
        counterpartyId: custRuc.id,
        currency: 'PEN',
        amount: '236.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(facturaRes.status).toBe(201);
    const factura = (await facturaRes.json()) as {
      id: string;
      voucherType: string;
      voucherNumber: string;
    };
    expect(factura.voucherType).toBe('01');
    expect(factura.voucherNumber).toBe('F001-00000001');

    const collectRucRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'collect-ruc-236',
      },
      body: JSON.stringify({
        saleId: factura.id,
        amount: '236.00',
        method: '008',
      }),
    });
    expect(collectRucRes.status).toBe(201);
    const collectedRuc = (await collectRucRes.json()) as typeof collected1Pay;
    expect(collectedRuc.payment.accountId).toBe(cashBox.id);

    // Concurrent sales get consecutive distinct Boleta correlativos (B001-00000002, B001-00000003)
    // (Note: B001-00000002 was used above by Admin's highSale, so Seller's concurrent boletas get 003 and 004)
    const [concSaleA, concSaleB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: 'this_system',
          voucherType: '03',
          counterpartyId: sinIdentificar.id,
          currency: 'PEN',
          amount: '50.00',
          includesIgv: true,
          paymentCondition: 'cash',
        }),
      }),
      fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          origin: 'this_system',
          voucherType: '03',
          counterpartyId: sinIdentificar.id,
          currency: 'PEN',
          amount: '70.00',
          includesIgv: true,
          paymentCondition: 'cash',
        }),
      }),
    ]);
    expect(concSaleA.status).toBe(201);
    expect(concSaleB.status).toBe(201);
    const saleConcA = (await concSaleA.json()) as {
      id: string;
      voucherNumber: string;
    };
    const saleConcB = (await concSaleB.json()) as {
      id: string;
      voucherNumber: string;
    };
    expect([saleConcA.voucherNumber, saleConcB.voucherNumber].sort()).toEqual([
      'B001-00000003',
      'B001-00000004',
    ]);

    const [concA, concB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenSellerA}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'collect-conc-a',
        },
        body: JSON.stringify({ saleId: saleConcA.id, amount: '50.00', method: '008' }),
      }),
      fetch(`${baseUrl}/api/v1/payments`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenSellerA}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'collect-conc-b',
        },
        body: JSON.stringify({ saleId: saleConcB.id, amount: '70.00', method: '008' }),
      }),
    ]);
    expect(concA.status).toBe(201);
    expect(concB.status).toBe(201);
    const concAData = {
      ...((await concA.json()) as typeof collected1Pay),
      sale: saleConcA,
    };
    const concBData = {
      ...((await concB.json()) as typeof collected1Pay),
      sale: saleConcB,
    };
    expect(concBData.payment.amount).toBe('70.00');

    // 6. Seller today endpoint shows Hoy cobré (118 + 50 + 70 = 238.00) with asOf and recentSales
    const sellerTodayRes1 = await fetch(`${baseUrl}/api/v1/seller/today`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerTodayRes1.status).toBe(200);
    const sellerToday1 = (await sellerTodayRes1.json()) as {
      hoyCobrePen: string;
      salesCountToday: number;
      asOf: string;
      recentSales: Array<{ id: string; paymentStatus: string }>;
    };
    expect(sellerToday1.hoyCobrePen).toBe('238.00');
    expect(sellerToday1.salesCountToday).toBe(3);

    // 7. POST /api/v1/payments on an existing Slice 04 sale (partial + excess blocked + settle)
    const createCustRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '44556677',
        legalName: 'Elena Ramos',
      }),
    });
    expect(createCustRes.status).toBe(201);
    const custElena = (await createCustRes.json()) as { id: string };

    const createSale4Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custElena.id,
        currency: 'PEN',
        amount: '300.00',
        includesIgv: true,
      }),
    });
    expect(createSale4Res.status).toBe(201);
    const sale4 = (await createSale4Res.json()) as { id: string };

    const payPartial1 = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'pay-partial-1',
      },
      body: JSON.stringify({ saleId: sale4.id, method: '008', amount: '100.00' }),
    });
    expect(payPartial1.status).toBe(201);
    const partialData1 = (await payPartial1.json()) as {
      obligation: { status: string; remainingAmount: string };
    };
    expect(partialData1.obligation.status).toBe('partial');
    expect(partialData1.obligation.remainingAmount).toBe('200.00');

    const payExcess = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'pay-excess-1',
      },
      body: JSON.stringify({ saleId: sale4.id, method: '008', amount: '250.00' }),
    });
    expect(payExcess.status).toBe(409);

    const payPartial2 = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'pay-partial-2',
      },
      body: JSON.stringify({
        saleId: sale4.id,
        method: 'yape',
        amount: '200.00',
        referenceNumber: 'OP-PARTIAL-2',
      }),
    });
    expect(payPartial2.status).toBe(201);
    const partialData2 = (await payPartial2.json()) as {
      obligation: { status: string; remainingAmount: string };
    };
    expect(partialData2.obligation.status).toBe('settled');
    expect(partialData2.obligation.remainingAmount).toBe('0.00');

    // 8. Reversal: Seller/Cashier/Accountant forbidden; Admin reverses Yape 118 -> status='reversed', counter ledger entry, balance restored
    const sellerReverseDenied = await fetch(
      `${baseUrl}/api/v1/payments/${collected1.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenSellerA}`,
          'Idempotency-Key': 'rev-denied-1',
        },
      },
    );
    expect(sellerReverseDenied.status).toBe(403);

    const cashierReverseDenied = await fetch(
      `${baseUrl}/api/v1/payments/${collected1.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenCashierA}`,
          'Idempotency-Key': 'rev-denied-2',
        },
      },
    );
    expect(cashierReverseDenied.status).toBe(403);

    const accReverseDenied = await fetch(
      `${baseUrl}/api/v1/payments/${collected1.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAccountantA}`,
          'Idempotency-Key': 'rev-denied-3',
        },
      },
    );
    expect(accReverseDenied.status).toBe(403);

    const adminReverseRes = await fetch(
      `${baseUrl}/api/v1/payments/${collected1.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'rev-admin-118',
        },
        body: JSON.stringify({ reason: 'Cobro duplicado de prueba' }),
      },
    );
    expect(adminReverseRes.status).toBe(200);
    const reversedData = (await adminReverseRes.json()) as {
      payment: { id: string; status: string };
      obligation: { status: string; settledAmount: string; remainingAmount: string };
      ledgerEntry: { id: string; direction: string; amount: string; sourceType: string };
    };
    expect(reversedData.payment.status).toBe('reversed');
    expect(reversedData.obligation.status).toBe('pending');
    expect(reversedData.obligation.settledAmount).toBe('0.00');
    expect(reversedData.obligation.remainingAmount).toBe('118.00');
    expect(reversedData.ledgerEntry.direction).toBe('out');
    expect(reversedData.ledgerEntry.amount).toBe('118.00');
    expect(reversedData.ledgerEntry.sourceType).toBe('payment');

    // Replay same reversal Idempotency-Key -> 200; different key -> 409
    const adminReverseReplay = await fetch(
      `${baseUrl}/api/v1/payments/${collected1.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Idempotency-Key': 'rev-admin-118',
        },
      },
    );
    expect(adminReverseReplay.status).toBe(200);

    const adminReverseDifferentKey = await fetch(
      `${baseUrl}/api/v1/payments/${collected1.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Idempotency-Key': 'rev-admin-118-other',
        },
      },
    );
    expect(adminReverseDifferentKey.status).toBe(409);

    // Seller today now excludes reversed 118 -> 50 + 70 = 120.00
    const sellerTodayAfterRev = (await (
      await fetch(`${baseUrl}/api/v1/seller/today`, {
        headers: { Authorization: `Bearer ${tokenSellerA}` },
      })
    ).json()) as { hoyCobrePen: string };
    expect(sellerTodayAfterRev.hoyCobrePen).toBe('120.00');

    // Yape wallet balance reflects +200.00 from sale4 (+118 and -118 cancelled out)
    const accountsAfter = (await (
      await fetch(`${baseUrl}/api/v1/accounts`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      })
    ).json()) as { items: Array<{ id: string; balance: string }> };
    const yapeAfter = accountsAfter.items.find((a) => a.id === yapeWallet.id);
    const cashAfter = accountsAfter.items.find((a) => a.id === cashBox.id);
    expect(yapeAfter?.balance).toBe('200.00');
    // CashBox: 100 opening + 236 + 50 + 70 + 100 = 556.00
    expect(cashAfter?.balance).toBe('556.00');

    // 8b. Multi-installment FIFO payment via POST /api/v1/payments on a 2-installment credit sale
    const todayIso = businessDate();
    const [yy, mm, dd] = todayIso.split('-').map(Number);
    const dueNextWeek = new Date(Date.UTC(yy ?? 2026, (mm ?? 1) - 1, (dd ?? 1) + 7))
      .toISOString()
      .slice(0, 10);
    const fifoSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custLuis.id,
        currency: 'PEN',
        amount: '200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: dueNextWeek,
        installmentCount: 2,
        installments: [
          { dueDate: todayIso, amount: '100.00' },
          { dueDate: dueNextWeek, amount: '100.00' },
        ],
      }),
    });
    expect(fifoSaleRes.status).toBe(201);
    const fifoSale = (await fifoSaleRes.json()) as {
      id: string;
      obligations: Array<{ id: string }>;
    };
    expect(fifoSale.obligations).toHaveLength(2);

    const fifoPayRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'pay-fifo-150',
      },
      body: JSON.stringify({
        saleId: fifoSale.id,
        method: '008',
        amount: '150.00',
      }),
    });
    expect(fifoPayRes.status).toBe(201);

    const fifoDetailRes = await fetch(`${baseUrl}/api/v1/sales/${fifoSale.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(fifoDetailRes.status).toBe(200);
    const fifoDetail = (await fifoDetailRes.json()) as {
      paymentStatus: string;
      paidAmount: string;
      remainingAmount: string;
      obligations: Array<{ status: string; settledAmount: string; remainingAmount: string }>;
    };
    expect(fifoDetail.paymentStatus).toBe('partial');
    expect(fifoDetail.paidAmount).toBe('150.00');
    expect(fifoDetail.remainingAmount).toBe('50.00');
    expect(fifoDetail.obligations[0]?.status).toBe('settled');
    expect(fifoDetail.obligations[0]?.settledAmount).toBe('100.00');
    expect(fifoDetail.obligations[1]?.status).toBe('partial');
    expect(fifoDetail.obligations[1]?.settledAmount).toBe('50.00');
    expect(fifoDetail.obligations[1]?.remainingAmount).toBe('50.00');

    // 9. RLS isolation across 2 orgs + DB Triggers & Immutability/No-DELETE enforcement
    const orgBPayments = (await (
      await fetch(`${baseUrl}/api/v1/payments`, {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      })
    ).json()) as { items: unknown[] };
    expect(orgBPayments.items).toHaveLength(0);

    const orgBReverseAttempt = await fetch(
      `${baseUrl}/api/v1/payments/${concAData.payment.id}/reverse`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokenAdminB}`,
          'Idempotency-Key': 'org-b-reverse-attempt',
        },
      },
    );
    expect(orgBReverseAttempt.status).toBe(404);

    const { pool, db } = createDb(appUserUrl);
    try {
      // Trigger: exceeding payment.amount in payment_allocations rejected
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(paymentAllocations).values({
            organizationId: seed.orgA.id,
            paymentId: concAData.payment.id,
            obligationId: concAData.obligation.id,
            allocatedAmount: '1.00',
          });
        }),
      ).rejects.toThrow();

      // Trigger: exceeding obligation.expected_amount across settled payments rejected
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          const [extraPayment] = await tx
            .insert(payments)
            .values({
              organizationId: seed.orgA.id,
              direction: 'in',
              kind: 'sale',
              saleId: concAData.sale.id,
              accountId: cashBox.id,
              method: '008',
              amount: '10.00',
              currency: 'PEN',
              paymentDate: '2026-12-02',
              status: 'settled',
              idempotencyKey: 'direct-trigger-excess-ob',
              createdBy: seed.users.adminA.id,
            })
            .returning();

          if (!extraPayment) throw new Error('Expected insert');

          await tx.insert(paymentAllocations).values({
            organizationId: seed.orgA.id,
            paymentId: extraPayment.id,
            obligationId: concAData.obligation.id,
            allocatedAmount: '10.00',
          });
        }),
      ).rejects.toThrow();

      // Trigger: payment immutability blocks mutating amount
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx
            .update(payments)
            .set({ amount: '9999.00' })
            .where(eq(payments.id, concAData.payment.id));
        }),
      ).rejects.toThrow();

      // Grants: DELETE forbidden on payments, payment_allocations, payment_obligations, payment_method_configs
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(payments);
        }),
      ).rejects.toThrow();

      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(paymentAllocations);
        }),
      ).rejects.toThrow();

      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(paymentObligations);
        }),
      ).rejects.toThrow();

      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(paymentMethodConfigs);
        }),
      ).rejects.toThrow();

      // Verify both original 'in' and counter 'out' ledger_entries exist in DB for reversed payment
      const revLedgerRows = await withOrganization(db, seed.orgA.id, async (tx) =>
        tx
          .select()
          .from(ledgerEntries)
          .where(
            and(
              eq(ledgerEntries.organizationId, seed.orgA.id),
              eq(ledgerEntries.sourcePaymentId, collected1.payment.id),
            ),
          ),
      );
      expect(revLedgerRows).toHaveLength(2);
      expect(revLedgerRows.map((r) => r.direction).sort()).toEqual(['in', 'out']);
    } finally {
      await pool.end();
    }
  });
});
