import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, sales, taxRates, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import { computeRucCheckDigit } from '@gestion-comercial/domain';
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

describe('Slice 04 integration: Registrar ventas + concurrencia FOR UPDATE + IGV + RLS + CHECK + CASL', () => {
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

  it('handles atomic concurrent correlativos, IGV derivation + snapshot, USD conversion, historical gaps/void-gap/duplicates, CASL, RLS, and CHECK constraints', async () => {
    // 1. Setup series & customers in Org A
    const createBoletaSeries = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B001',
        numberingMode: 'auto',
        isDefault: true,
      }),
    });
    expect(createBoletaSeries.status).toBe(201);
    const boletaSeries = (await createBoletaSeries.json()) as { id: string };

    const createClosedFacturaSeries = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F001',
        numberingMode: 'manual',
        startingCorrelativo: 1,
        lastUsedCorrelativo: 50,
        validFrom: '2023-01-01',
        externalSystem: 'Alegra',
      }),
    });
    expect(createClosedFacturaSeries.status).toBe(201);
    const f001 = (await createClosedFacturaSeries.json()) as { id: string };

    const closeF001 = await fetch(`${baseUrl}/api/v1/config/voucher-series/${f001.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        validTo: '2025-06-30',
        reason: 'Migración completada a emisión nueva',
      }),
    });
    expect(closeF001.status).toBe(200);

    const customerRuc = makeValidRuc('2055443322');
    const createCustRuc = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: customerRuc,
        legalName: 'Distribuidora Soluciones S.A.C.',
      }),
    });
    expect(createCustRuc.status).toBe(201);
    const custRuc = (await createCustRuc.json()) as { id: string };

    const createCustDni = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '44556677',
        legalName: 'Rosa Elena Torres',
      }),
    });
    expect(createCustDni.status).toBe(201);
    const custDni = (await createCustDni.json()) as { id: string };

    // 2. Concurrency: 4 simultaneous auto-numbered boletas must get distinct consecutive correlativos 1..4
    const concurrentBodies = [
      {
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '118.00',
        includesIgv: true,
      },
      {
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '100.00',
        includesIgv: false,
      },
      {
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'USD',
        exchangeRate: '3.7500',
        amount: '100.00',
        includesIgv: true,
      },
      {
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '59.00',
        includesIgv: true,
      },
    ];

    const concurrentResponses = await Promise.all(
      concurrentBodies.map((payload) =>
        fetch(`${baseUrl}/api/v1/sales`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenAdminA}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }),
      ),
    );

    for (const res of concurrentResponses) {
      expect(res.status).toBe(201);
    }

    const createdConcurrent = (await Promise.all(
      concurrentResponses.map((r) => r.json()),
    )) as Array<{
      id: string;
      correlativo: number;
      voucherNumber: string;
      subtotal: string;
      igvAmount: string;
      igvRate: string;
      total: string;
      totalPen: string;
      currency: string;
      sunatStatus: string;
      origin: string;
    }>;

    // Never expose internalNumber in JSON
    for (const item of createdConcurrent) {
      expect('internalNumber' in item).toBe(false);
      expect(item.origin).toBe('this_system');
      expect(item.sunatStatus).toBe('not_applicable');
    }

    const correlativos = createdConcurrent.map((s) => s.correlativo).sort((a, b) => a - b);
    expect(correlativos).toEqual([1, 2, 3, 4]);

    const pen118 = createdConcurrent[0];
    expect(pen118?.subtotal).toBe('100.00');
    expect(pen118?.igvAmount).toBe('18.00');
    expect(pen118?.igvRate).toBe('0.1800');
    expect(pen118?.total).toBe('118.00');

    const exclIgv = createdConcurrent[1];
    expect(exclIgv?.subtotal).toBe('100.00');
    expect(exclIgv?.igvAmount).toBe('18.00');
    expect(exclIgv?.total).toBe('118.00');

    const usd100 = createdConcurrent[2];
    expect(usd100?.currency).toBe('USD');
    expect(usd100?.total).toBe('100.00');
    expect(usd100?.totalPen).toBe('375.00');

    // Verify voucher_series lastUsedCorrelativo === 4
    const seriesList = (await (
      await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      })
    ).json()) as {
      items: Array<{ id: string; lastUsedCorrelativo: number; nextCorrelativo: number }>;
    };
    const updatedB001 = seriesList.items.find((s) => s.id === boletaSeries.id);
    expect(updatedB001?.lastUsedCorrelativo).toBe(4);
    expect(updatedB001?.nextCorrelativo).toBe(5);

    // 3. Tax rate snapshot test: insert a historical 19% IGV rate for 2010 and verify existing sales keep 0.1800
    const { pool: adminPool, db: adminDb } = createDb(adminUrl);
    try {
      await adminDb.insert(taxRates).values({
        organizationId: seed.orgA.id,
        kind: 'igv',
        rate: '0.1900',
        validFrom: '2003-08-01',
        validTo: '2011-02-28',
        legalReference: 'Ley N.° 28033 — IGV histórico 19%',
        createdBy: seed.users.adminA.id,
      });

      const dbSalesRows = await withOrganization(adminDb, seed.orgA.id, async (tx) =>
        tx.select().from(sales).where(eq(sales.organizationId, seed.orgA.id)),
      );
      expect(dbSalesRows).toHaveLength(4);
      expect(dbSalesRows.map((r) => r.internalNumber).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
      for (const row of dbSalesRows) {
        expect(row.igvRate).toBe('0.1800');
      }
    } finally {
      await adminPool.end();
    }

    // 4. Historical external sales: F001-45, gap F001-46 via void-gap, F001-47, duplicate F001-45 blocked
    const hist45Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'external',
        voucherType: '01',
        series: 'F001',
        correlativo: 45,
        issueDate: '2025-05-10',
        sunatStatus: 'accepted',
        counterpartyId: custRuc.id,
        currency: 'PEN',
        amount: '236.00',
        includesIgv: true,
      }),
    });
    expect(hist45Res.status).toBe(201);
    const hist45 = (await hist45Res.json()) as {
      id: string;
      voucherNumber: string;
      warnings: Array<{ code: string }>;
    };
    expect(hist45.voucherNumber).toBe('F001-00000045');
    expect(hist45.warnings.some((w) => w.code === 'closed_series')).toBe(true);

    const check47BeforeGap = (await (
      await fetch(
        `${baseUrl}/api/v1/sales/check-number?voucherType=01&series=F001&correlativo=47`,
        {
          headers: { Authorization: `Bearer ${tokenAdminA}` },
        },
      )
    ).json()) as {
      isDuplicate: boolean;
      warnings: Array<{ code: string; message: string; missingCorrelativos?: number[] }>;
    };
    expect(check47BeforeGap.isDuplicate).toBe(false);
    const gapWarn = check47BeforeGap.warnings.find((w) => w.code === 'gap');
    expect(gapWarn?.message).toBe('F001-00000046 no está registrado.');
    expect(gapWarn?.missingCorrelativos).toEqual([46]);

    // Fill gap 46 with void-gap
    const voidGapRes = await fetch(`${baseUrl}/api/v1/sales/void-gap`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F001',
        correlativo: 46,
        issueDate: '2025-05-11',
      }),
    });
    expect(voidGapRes.status).toBe(201);
    const voidGapSale = (await voidGapRes.json()) as {
      status: string;
      total: string;
      counterpartyId: string | null;
      sunatStatus: string;
    };
    expect(voidGapSale.status).toBe('voided');
    expect(voidGapSale.total).toBe('0.00');
    expect(voidGapSale.counterpartyId).toBeNull();
    expect(voidGapSale.sunatStatus).toBe('voided');

    // Now check 47 has no gap
    const check47AfterGap = (await (
      await fetch(
        `${baseUrl}/api/v1/sales/check-number?voucherType=01&series=F001&correlativo=47`,
        {
          headers: { Authorization: `Bearer ${tokenAdminA}` },
        },
      )
    ).json()) as { warnings: Array<{ code: string }> };
    expect(check47AfterGap.warnings.some((w) => w.code === 'gap')).toBe(false);

    // Register F001-47
    const hist47Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'external',
        voucherType: '01',
        series: 'F001',
        correlativo: 47,
        issueDate: '2025-05-12',
        sunatStatus: 'accepted',
        counterpartyId: custRuc.id,
        currency: 'PEN',
        amount: '1180.00',
        includesIgv: true,
      }),
    });
    expect(hist47Res.status).toBe(201);

    // Check duplicate F001-45 and attempt duplicate create -> 409
    const check45Dup = (await (
      await fetch(
        `${baseUrl}/api/v1/sales/check-number?voucherType=01&series=F001&correlativo=45`,
        {
          headers: { Authorization: `Bearer ${tokenAdminA}` },
        },
      )
    ).json()) as { isDuplicate: boolean; blockingError: string | null };
    expect(check45Dup.isDuplicate).toBe(true);
    expect(check45Dup.blockingError).toContain('Ya existe una factura F001-00000045');

    const dup45CreateRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'external',
        voucherType: '01',
        series: 'F001',
        correlativo: 45,
        issueDate: '2025-05-10',
        sunatStatus: 'accepted',
        counterpartyId: custRuc.id,
        currency: 'PEN',
        amount: '236.00',
        includesIgv: true,
      }),
    });
    expect(dup45CreateRes.status).toBe(409);
    expect(dup45CreateRes.headers.get('content-type')).toContain('application/problem+json');

    // Out-of-range check for closed F001 (declared 1..50 -> 55 warns out_of_range)
    const check55OutOfRange = (await (
      await fetch(
        `${baseUrl}/api/v1/sales/check-number?voucherType=01&series=F001&correlativo=55`,
        {
          headers: { Authorization: `Bearer ${tokenAdminA}` },
        },
      )
    ).json()) as { isDuplicate: boolean; warnings: Array<{ code: string }> };
    expect(check55OutOfRange.isDuplicate).toBe(false);
    expect(check55OutOfRange.warnings.some((w) => w.code === 'out_of_range')).toBe(true);

    // 5. Void sale as Admin (never DELETE)
    const voidRes = await fetch(`${baseUrl}/api/v1/sales/${pen118?.id}/void`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'Anulación de prueba' }),
    });
    expect(voidRes.status).toBe(200);
    const voidedSale = (await voidRes.json()) as { status: string; notes: string | null };
    expect(voidedSale.status).toBe('voided');
    expect(voidedSale.notes).toContain('Anulación de prueba');

    const secondVoid = await fetch(`${baseUrl}/api/v1/sales/${pen118?.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(secondVoid.status).toBe(409);

    // 6. CASL rules for Seller, Cashier, and Accountant
    const sellerCreate = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '45.00',
        includesIgv: true,
      }),
    });
    expect(sellerCreate.status).toBe(201);
    const sellerSale = (await sellerCreate.json()) as { id: string; correlativo: number };
    expect(sellerSale.correlativo).toBe(5);

    const sellerList = (await (
      await fetch(`${baseUrl}/api/v1/sales`, {
        headers: { Authorization: `Bearer ${tokenSellerA}` },
      })
    ).json()) as { items: Array<{ id: string }> };
    expect(sellerList.items.map((s) => s.id)).toEqual([sellerSale.id]);

    const sellerReadOther = await fetch(`${baseUrl}/api/v1/sales/${hist45.id}`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerReadOther.status).toBe(403);

    const sellerCheckNumber = await fetch(
      `${baseUrl}/api/v1/sales/check-number?voucherType=01&series=F001&correlativo=48`,
      { headers: { Authorization: `Bearer ${tokenSellerA}` } },
    );
    expect(sellerCheckNumber.status).toBe(403);

    const sellerExternal = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'external',
        voucherType: '01',
        series: 'F001',
        correlativo: 48,
        issueDate: '2025-05-12',
        counterpartyId: custRuc.id,
        currency: 'PEN',
        amount: '118.00',
        includesIgv: true,
      }),
    });
    expect(sellerExternal.status).toBe(403);

    const sellerVoid = await fetch(`${baseUrl}/api/v1/sales/${sellerSale.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerVoid.status).toBe(403);

    // Cashier can check-number and see all sales, but cannot void or void-gap
    const cashierCheck = await fetch(
      `${baseUrl}/api/v1/sales/check-number?voucherType=01&series=F001&correlativo=48`,
      { headers: { Authorization: `Bearer ${tokenCashierA}` } },
    );
    expect(cashierCheck.status).toBe(200);

    const cashierVoidGap = await fetch(`${baseUrl}/api/v1/sales/void-gap`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ voucherType: '01', series: 'F001', correlativo: 48 }),
    });
    expect(cashierVoidGap.status).toBe(403);

    const cashierVoid = await fetch(`${baseUrl}/api/v1/sales/${sellerSale.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenCashierA}` },
    });
    expect(cashierVoid.status).toBe(403);

    // Accountant read-only
    const accList = await fetch(`${baseUrl}/api/v1/sales`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accList.status).toBe(200);

    const accCreate = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '50.00',
        includesIgv: true,
      }),
    });
    expect(accCreate.status).toBe(403);

    // 6b. Corte Vertical 1: Contado vs Crédito con cuotas y fecha límite de pago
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

    // Cash sale creates 1 pending obligation (dueDate = issueDate) and 0 payments
    const cashCreateRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '150.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(cashCreateRes.status).toBe(201);
    const cashCreated = (await cashCreateRes.json()) as {
      id: string;
      issueDate: string;
      paymentCondition: string;
      creditDueDate: string | null;
      installmentCount: number;
      paymentStatus: string;
      paidAmount: string;
      remainingAmount: string;
      obligations: Array<{ dueDate: string; expectedAmount: string; status: string }>;
    };
    expect(cashCreated.paymentCondition).toBe('cash');
    expect(cashCreated.creditDueDate).toBeNull();
    expect(cashCreated.installmentCount).toBe(1);
    expect(cashCreated.paymentStatus).toBe('pending');
    expect(cashCreated.paidAmount).toBe('0.00');
    expect(cashCreated.remainingAmount).toBe('150.00');
    expect(cashCreated.obligations).toHaveLength(1);
    expect(cashCreated.obligations[0]?.dueDate).toBe(cashCreated.issueDate);
    expect(cashCreated.obligations[0]?.status).toBe('pending');

    // Credit validation rejections: unidentified customer, dueDate < issueDate, sum mismatch, unidentified boleta >= 700
    const [yy, mm, dd] = cashCreated.issueDate.split('-').map(Number);
    const yesterdayIso = new Date(Date.UTC(yy ?? 2026, (mm ?? 1) - 1, (dd ?? 1) - 1))
      .toISOString()
      .slice(0, 10);
    const plus15Iso = new Date(Date.UTC(yy ?? 2026, (mm ?? 1) - 1, (dd ?? 1) + 15))
      .toISOString()
      .slice(0, 10);
    const plus30Iso = new Date(Date.UTC(yy ?? 2026, (mm ?? 1) - 1, (dd ?? 1) + 30))
      .toISOString()
      .slice(0, 10);

    const creditUnidRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificar.id,
        currency: 'PEN',
        amount: '200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: plus30Iso,
        installmentCount: 2,
      }),
    });
    expect(creditUnidRes.status).toBe(400);

    const creditPastDueRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: yesterdayIso,
        installmentCount: 2,
      }),
    });
    expect(creditPastDueRes.status).toBe(400);

    const creditMismatchRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '200.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: plus30Iso,
        installmentCount: 2,
        installments: [
          { dueDate: cashCreated.issueDate, amount: '100.00' },
          { dueDate: plus30Iso, amount: '90.00' },
        ],
      }),
    });
    expect(creditMismatchRes.status).toBe(400);

    const boletaHighUnidRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificar.id,
        currency: 'PEN',
        amount: '750.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(boletaHighUnidRes.status).toBe(400);

    // Auto-distributed 3-installment credit sale up to creditDueDate
    const autoCreditRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '300.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: plus30Iso,
        installmentCount: 3,
      }),
    });
    expect(autoCreditRes.status).toBe(201);
    const autoCredit = (await autoCreditRes.json()) as {
      id: string;
      paymentCondition: string;
      creditDueDate: string | null;
      installmentCount: number;
      obligations: Array<{ dueDate: string; expectedAmount: string; status: string }>;
    };
    expect(autoCredit.paymentCondition).toBe('credit');
    expect(autoCredit.creditDueDate).toBe(plus30Iso);
    expect(autoCredit.installmentCount).toBe(3);
    expect(autoCredit.obligations).toHaveLength(3);
    expect(autoCredit.obligations[2]?.dueDate).toBe(plus30Iso);

    // Custom editable installments sum to total
    const customCreditRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: custDni.id,
        currency: 'PEN',
        amount: '250.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: plus30Iso,
        installmentCount: 2,
        installments: [
          { dueDate: plus15Iso, amount: '50.00' },
          { dueDate: plus30Iso, amount: '200.00' },
        ],
      }),
    });
    expect(customCreditRes.status).toBe(201);
    const customCredit = (await customCreditRes.json()) as {
      id: string;
      obligations: Array<{ dueDate: string; expectedAmount: string }>;
    };
    expect(customCredit.obligations.map((o) => o.expectedAmount)).toEqual(['50.00', '200.00']);

    // Filter sales by paymentCondition and paymentStatus
    const filterCreditRes = await fetch(
      `${baseUrl}/api/v1/sales?paymentCondition=credit&paymentStatus=pending`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(filterCreditRes.status).toBe(200);
    const filterCredit = (await filterCreditRes.json()) as {
      items: Array<{ id: string; paymentCondition: string; paymentStatus: string }>;
    };
    expect(filterCredit.items.length).toBeGreaterThanOrEqual(2);
    expect(
      filterCredit.items.every(
        (s) => s.paymentCondition === 'credit' && s.paymentStatus === 'pending',
      ),
    ).toBe(true);
    expect(filterCredit.items.some((s) => s.id === autoCredit.id)).toBe(true);
    expect(filterCredit.items.some((s) => s.id === cashCreated.id)).toBe(false);

    // 7. RLS isolation in Org B + DB CHECK constraints & no DELETE for app_user
    const orgBList = (await (
      await fetch(`${baseUrl}/api/v1/sales`, {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      })
    ).json()) as { items: unknown[] };
    expect(orgBList.items).toHaveLength(0);

    const orgBGet = await fetch(`${baseUrl}/api/v1/sales/${hist45.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBGet.status).toBe(404);

    const orgBVoid = await fetch(`${baseUrl}/api/v1/sales/${hist45.id}/void`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBVoid.status).toBe(404);

    const { pool, db } = createDb(appUserUrl);
    try {
      // Violate sales_total_consistent
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(sales).values({
            organizationId: seed.orgA.id,
            internalNumber: 9991,
            voucherType: '03',
            series: 'B001',
            correlativo: 991,
            issueDate: '2026-12-01',
            counterpartyId: custDni.id,
            currency: 'PEN',
            subtotal: '100.00',
            igvRate: '0.1800',
            igvAmount: '18.00',
            total: '120.00',
            status: 'confirmed',
            origin: 'this_system',
            sunatStatus: 'not_applicable',
            createdBy: seed.users.adminA.id,
          });
        }),
      ).rejects.toThrow();

      // Violate sales_currency_exchange_rate_check
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(sales).values({
            organizationId: seed.orgA.id,
            internalNumber: 9992,
            voucherType: '03',
            series: 'B001',
            correlativo: 992,
            issueDate: '2026-12-01',
            counterpartyId: custDni.id,
            currency: 'USD',
            exchangeRate: null,
            subtotal: '100.00',
            igvRate: '0.1800',
            igvAmount: '18.00',
            total: '118.00',
            status: 'confirmed',
            origin: 'this_system',
            sunatStatus: 'not_applicable',
            createdBy: seed.users.adminA.id,
          });
        }),
      ).rejects.toThrow();

      // Violate sales_sunat_status_requires_number_check
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(sales).values({
            organizationId: seed.orgA.id,
            internalNumber: 9993,
            voucherType: '03',
            series: null,
            correlativo: null,
            issueDate: '2026-12-01',
            counterpartyId: custDni.id,
            currency: 'PEN',
            subtotal: '100.00',
            igvRate: '0.1800',
            igvAmount: '18.00',
            total: '118.00',
            status: 'confirmed',
            origin: 'external',
            sunatStatus: 'accepted',
            createdBy: seed.users.adminA.id,
          });
        }),
      ).rejects.toThrow();

      // Violate sales_non_voided_requires_counterparty_check
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(sales).values({
            organizationId: seed.orgA.id,
            internalNumber: 9994,
            voucherType: '03',
            series: 'B001',
            correlativo: 994,
            issueDate: '2026-12-01',
            counterpartyId: null,
            currency: 'PEN',
            subtotal: '100.00',
            igvRate: '0.1800',
            igvAmount: '18.00',
            total: '118.00',
            status: 'confirmed',
            origin: 'this_system',
            sunatStatus: 'not_applicable',
            createdBy: seed.users.adminA.id,
          });
        }),
      ).rejects.toThrow();

      // DELETE forbidden for app_user
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(sales);
        }),
      ).rejects.toThrow();
    } finally {
      await pool.end();
    }
  });

  it('supports optional Idempotency-Key replay and conflict detection on POST /sales', async () => {
    const custRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        documentType: '1',
        documentNumber: '78901234',
        legalName: 'Cliente Idempotente Venta',
        isCustomer: true,
        isSupplier: false,
      }),
    });
    expect(custRes.status).toBe(201);
    const customer = (await custRes.json()) as { id: string };

    const salePayload = {
      origin: 'this_system',
      voucherType: '03',
      counterpartyId: customer.id,
      currency: 'PEN',
      amount: '59.00',
      includesIgv: true,
    };

    const firstRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'sale-idem-test-1',
      },
      body: JSON.stringify(salePayload),
    });
    expect(firstRes.status).toBe(201);
    const first = (await firstRes.json()) as { id: string; correlativo: number | null };

    const replayRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'sale-idem-test-1',
      },
      body: JSON.stringify(salePayload),
    });
    expect(replayRes.status).toBe(201);
    const replay = (await replayRes.json()) as { id: string; correlativo: number | null };
    expect(replay.id).toBe(first.id);
    expect(replay.correlativo).toBe(first.correlativo);

    const conflictRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'sale-idem-test-1',
      },
      body: JSON.stringify({ ...salePayload, amount: '118.00' }),
    });
    expect(conflictRes.status).toBe(409);
  });
});
