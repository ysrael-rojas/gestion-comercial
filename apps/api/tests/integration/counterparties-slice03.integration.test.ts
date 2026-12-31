import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { counterparties, createDb, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import { computeRucCheckDigit } from '@gestion-comercial/domain';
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

describe('Slice 03 integration: Clientes y proveedores + RLS + CHECK + CASL', () => {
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

  it('enforces RUC/DNI validation, per-org uniqueness, cross-role unification, search/cursor pagination, CASL, RLS, and DB CHECK', async () => {
    const rucCustomer1 = makeValidRuc('2051234567');
    const rucSupplier1 = makeValidRuc('2069876543');

    // 1. Invalid RUC (bad check digit) & invalid DNI rejected with 400 RFC 9457
    const badCheckDigit = (Number(rucCustomer1.slice(-1)) + 1) % 10;
    const badRuc = `${rucCustomer1.slice(0, 10)}${badCheckDigit}`;

    const badRucRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: badRuc,
        legalName: 'RUC Malo S.A.C.',
      }),
    });
    expect(badRucRes.status).toBe(400);
    expect(badRucRes.headers.get('content-type')).toContain('application/problem+json');
    const badRucProblem = (await badRucRes.json()) as {
      detail: string;
      errors?: Array<{ message: string }>;
    };
    expect(badRucProblem.errors?.[0]?.message).toContain(
      'El RUC tiene 11 dígitos y termina en dígito verificador.',
    );

    const badDniRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '12345',
        legalName: 'DNI Corto',
      }),
    });
    expect(badDniRes.status).toBe(400);

    // 2. Create valid RUC customer, DNI customer (via seller), and RUC supplier (via cashier)
    const createCustRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: rucCustomer1,
        legalName: 'Andina Textiles S.A.C.',
        tradeName: 'Andina',
        paymentTermsDays: 0,
      }),
    });
    expect(createCustRes.status).toBe(201);
    const custRuc = (await createCustRes.json()) as {
      id: string;
      isCustomer: boolean;
      isSupplier: boolean;
    };
    expect(custRuc.isCustomer).toBe(true);
    expect(custRuc.isSupplier).toBe(false);

    // Seller can create a customer (201), cannot create supplier (403), cannot PATCH (403)
    const sellerCustRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '41234567',
        legalName: 'Beatriz Quispe',
      }),
    });
    expect(sellerCustRes.status).toBe(201);

    const sellerSupplierRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: rucSupplier1,
        legalName: 'Distribuidora Sur S.A.C.',
      }),
    });
    expect(sellerSupplierRes.status).toBe(403);

    const sellerPatchRes = await fetch(`${baseUrl}/api/v1/counterparties/${custRuc.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenSellerA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone: '999888777' }),
    });
    expect(sellerPatchRes.status).toBe(403);

    // Cashier creates supplier with 30 days
    const cashierSupRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenCashierA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: rucSupplier1,
        legalName: 'Distribuidora Sur S.A.C.',
        paymentTermsDays: 30,
      }),
    });
    expect(cashierSupRes.status).toBe(201);
    const sup = (await cashierSupRes.json()) as { id: string; paymentTermsDays: number };
    expect(sup.paymentTermsDays).toBe(30);

    // Accountant can read (200) but cannot create or patch (403)
    const accountantListRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantListRes.status).toBe(200);
    expect(((await accountantListRes.json()) as { items: unknown[] }).items).toHaveLength(3);

    const accountantCreateRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '48888888',
        legalName: 'No debe crearse',
      }),
    });
    expect(accountantCreateRes.status).toBe(403);

    // 3. Duplicate document in same role returns 409 RFC 9457
    const dupRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: rucCustomer1,
        legalName: 'Duplicado',
      }),
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.headers.get('content-type')).toContain('application/problem+json');

    // 4. Cross-role conflict -> unifyIfExists merges onto the same row id
    const crossConflictRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: rucCustomer1,
        legalName: 'Andina Textiles S.A.C.',
        paymentTermsDays: 15,
      }),
    });
    expect(crossConflictRes.status).toBe(409);
    const crossProblem = (await crossConflictRes.json()) as { title: string };
    expect(crossProblem.title).toBe('Documento ya registrado en otro rol');

    const unifyRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: rucCustomer1,
        legalName: 'Andina Textiles S.A.C.',
        paymentTermsDays: 15,
        unifyIfExists: true,
      }),
    });
    expect(unifyRes.status).toBe(201);
    const unified = (await unifyRes.json()) as {
      id: string;
      isCustomer: boolean;
      isSupplier: boolean;
      paymentTermsDays: number;
    };
    expect(unified.id).toBe(custRuc.id);
    expect(unified.isCustomer).toBe(true);
    expect(unified.isSupplier).toBe(true);
    expect(unified.paymentTermsDays).toBe(15);

    // 5. Soft deactivation via PATCH + activeOnly filter + search + cursor pagination
    const deactivateRes = await fetch(`${baseUrl}/api/v1/counterparties/${sup.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isActive: false }),
    });
    expect(deactivateRes.status).toBe(200);
    expect(((await deactivateRes.json()) as { isActive: boolean }).isActive).toBe(false);

    const activeSuppliers = (await (
      await fetch(`${baseUrl}/api/v1/counterparties?role=supplier&activeOnly=true`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      })
    ).json()) as { items: Array<{ id: string }> };
    expect(activeSuppliers.items.map((item) => item.id)).toEqual([custRuc.id]);

    const searchRes = (await (
      await fetch(`${baseUrl}/api/v1/counterparties?role=customer&q=Beatriz`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      })
    ).json()) as { items: Array<{ documentNumber: string }> };
    expect(searchRes.items).toHaveLength(1);
    expect(searchRes.items[0]?.documentNumber).toBe('41234567');

    // Pagination limit=1 across 2 customers
    const page1 = (await (
      await fetch(`${baseUrl}/api/v1/counterparties?role=customer&limit=1`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      })
    ).json()) as { items: Array<{ id: string }>; nextCursor: string | null };
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = (await (
      await fetch(
        `${baseUrl}/api/v1/counterparties?role=customer&limit=1&cursor=${encodeURIComponent(page1.nextCursor ?? '')}`,
        { headers: { Authorization: `Bearer ${tokenAdminA}` } },
      )
    ).json()) as { items: Array<{ id: string }>; nextCursor: string | null };
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);
    expect(page2.nextCursor).toBeNull();

    // 6. Org B RLS isolation + same RUC allowed in Org B
    const orgBList = (await (
      await fetch(`${baseUrl}/api/v1/counterparties`, {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      })
    ).json()) as { items: unknown[] };
    expect(orgBList.items).toHaveLength(0);

    const orgBGet = await fetch(`${baseUrl}/api/v1/counterparties/${custRuc.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBGet.status).toBe(404);

    const orgBPatch = await fetch(`${baseUrl}/api/v1/counterparties/${custRuc.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ legalName: 'Hack' }),
    });
    expect(orgBPatch.status).toBe(404);

    const orgBSameRucRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '6',
        documentNumber: rucCustomer1,
        legalName: 'Andina Textiles S.A.C. (La Luna)',
      }),
    });
    expect(orgBSameRucRes.status).toBe(201);

    // 7. DB-level CHECK (is_customer OR is_supplier) and no DELETE privilege for app_user
    const { pool, db } = createDb(appUserUrl);
    try {
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.insert(counterparties).values({
            organizationId: seed.orgA.id,
            isCustomer: false,
            isSupplier: false,
            documentType: '1',
            documentNumber: '99887766',
            legalName: 'Sin Rol',
            createdBy: seed.users.adminA.id,
          });
        }),
      ).rejects.toThrow();

      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(counterparties);
        }),
      ).rejects.toThrow();
    } finally {
      await pool.end();
    }
  });
});
