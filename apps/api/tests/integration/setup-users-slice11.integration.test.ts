import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { configAuditLog, createDb, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { desc, eq } from 'drizzle-orm';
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

describe('Slice 11 integration: Setup wizard, config/users, role permissions, deactivation & RLS', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
  let tokenAccountantA: string;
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
    tokenAccountantA = await signInBearer(baseUrl, seed.users.accountantA.email, 'Contador1234!');
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('completes setup for an unconfigured org, creates a seller, validates permissions, updates/reverts/deactivates, and isolates orgs', async () => {
    // 1. orgB starts unconfigured
    const meBInitialRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(meBInitialRes.status).toBe(200);
    const meBInitial = (await meBInitialRes.json()) as { isSetupComplete: boolean };
    expect(meBInitial.isSetupComplete).toBe(false);

    const statusInitialRes = await fetch(`${baseUrl}/api/v1/setup/status`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(statusInitialRes.status).toBe(200);
    const statusInitial = (await statusInitialRes.json()) as {
      isSetupComplete: boolean;
      canComplete: boolean;
      missingRequirements: string[];
      steps: {
        company: { completed: boolean };
        cashBox: { completed: boolean };
        voucherSeries: { completed: boolean };
        paymentMethods: { completed: boolean };
        team: { completed: boolean };
      };
    };
    expect(statusInitial.isSetupComplete).toBe(false);
    expect(statusInitial.canComplete).toBe(false);
    expect(statusInitial.steps.company.completed).toBe(true);
    expect(statusInitial.steps.cashBox.completed).toBe(false);
    expect(statusInitial.steps.voucherSeries.completed).toBe(false);
    expect(statusInitial.steps.paymentMethods.completed).toBe(true);
    expect(statusInitial.missingRequirements.length).toBeGreaterThanOrEqual(2);

    const earlyCompleteRes = await fetch(`${baseUrl}/api/v1/setup/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(earlyCompleteRes.status).toBe(400);
    expect(earlyCompleteRes.headers.get('content-type')).toContain('application/problem+json');

    // 2. Create cash box + auto Boleta series for orgB
    const createCashBoxRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Principal Luna',
        currency: 'PEN',
        openingBalance: '100.00',
      }),
    });
    expect(createCashBoxRes.status).toBe(201);

    const createSeriesRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B001',
        numberingMode: 'auto',
        lastUsedCorrelativo: 0,
        isDefault: true,
      }),
    });
    expect(createSeriesRes.status).toBe(201);

    // Ensure Efectivo does not require operation reference on orgB
    const pmConfigRes = await fetch(`${baseUrl}/api/v1/config/payment-methods`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(pmConfigRes.status).toBe(200);
    const pmConfig = (await pmConfigRes.json()) as {
      items: Array<{
        method: string;
        isEnabled: boolean;
        displayOrder: number;
        requiresReference: boolean;
        labelOverride: string | null;
      }>;
    };
    const updatePmRes = await fetch(`${baseUrl}/api/v1/config/payment-methods`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: pmConfig.items.map((item) => ({
          method: item.method,
          isEnabled: item.method === '008' ? true : item.isEnabled,
          displayOrder: item.displayOrder,
          requiresReference: item.method === '008' ? false : item.requiresReference,
          labelOverride: item.labelOverride,
        })),
      }),
    });
    expect(updatePmRes.status).toBe(200);

    const statusReadyRes = await fetch(`${baseUrl}/api/v1/setup/status`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(statusReadyRes.status).toBe(200);
    const statusReady = (await statusReadyRes.json()) as {
      canComplete: boolean;
      missingRequirements: string[];
    };
    expect(statusReady.canComplete).toBe(true);
    expect(statusReady.missingRequirements).toEqual([]);

    // 3. Create Seller in orgB via POST /api/v1/config/users
    const sellerEmail = 'vendedor.luna@laluna.pe';
    const createSellerRes = await fetch(`${baseUrl}/api/v1/config/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Luis Torres',
        email: sellerEmail,
        password: 'Vendedor1234!',
        role: 'seller',
      }),
    });
    expect(createSellerRes.status).toBe(201);
    const createdSeller = (await createSellerRes.json()) as {
      id: string;
      userId: string;
      role: string;
      roleLabel: string;
      isActive: boolean;
    };
    expect(createdSeller.role).toBe('seller');
    expect(createdSeller.roleLabel).toBe('Vendedor');
    expect(createdSeller.isActive).toBe(true);

    // Sign in as newly created Seller -> check CASL & setup status
    const tokenSellerB = await signInBearer(baseUrl, sellerEmail, 'Vendedor1234!');
    const sellerStatusRes = await fetch(`${baseUrl}/api/v1/setup/status`, {
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect(sellerStatusRes.status).toBe(200);
    const sellerStatus = (await sellerStatusRes.json()) as { isSetupComplete: boolean };
    expect(sellerStatus.isSetupComplete).toBe(false);

    const sellerListUsersRes = await fetch(`${baseUrl}/api/v1/config/users`, {
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect(sellerListUsersRes.status).toBe(403);

    const sellerCompleteSetupRes = await fetch(`${baseUrl}/api/v1/setup/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect(sellerCompleteSetupRes.status).toBe(403);

    // 4. Complete setup as orgB Admin (and verify idempotency)
    const completeRes = await fetch(`${baseUrl}/api/v1/setup/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as { isSetupComplete: boolean };
    expect(completed.isSetupComplete).toBe(true);

    const completeAgainRes = await fetch(`${baseUrl}/api/v1/setup/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(completeAgainRes.status).toBe(200);

    const meBAfterRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(meBAfterRes.status).toBe(200);
    const meBAfter = (await meBAfterRes.json()) as { isSetupComplete: boolean };
    expect(meBAfter.isSetupComplete).toBe(true);

    // 5. Newly created Seller can emit & collect a cash sale, but cannot read org config or reports
    const custBRes = await fetch(`${baseUrl}/api/v1/counterparties?role=customer`, {
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect(custBRes.status).toBe(200);
    const custBList = (await custBRes.json()) as {
      items: Array<{ id: string; documentType: string }>;
    };
    let sinIdentificarB = custBList.items.find((c) => c.documentType === '0');
    if (!sinIdentificarB) {
      const createUnidBRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenSellerB}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isCustomer: true,
          isSupplier: false,
          documentType: '0',
          documentNumber: '00000000',
          legalName: 'Sin identificar',
        }),
      });
      expect(createUnidBRes.status).toBe(201);
      sinIdentificarB = (await createUnidBRes.json()) as { id: string; documentType: string };
    }

    const sellerSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: sinIdentificarB.id,
        currency: 'PEN',
        amount: '35.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(sellerSaleRes.status).toBe(201);
    const sellerSale = (await sellerSaleRes.json()) as { id: string };

    const sellerCollectRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenSellerB}`,
        'Content-Type': 'application/json',
        'idempotency-key': 'slice11-seller-collect-1',
      },
      body: JSON.stringify({
        saleId: sellerSale.id,
        amount: '35.00',
        method: '008',
      }),
    });
    expect(sellerCollectRes.status).toBe(201);

    const sellerReadOrgRes = await fetch(`${baseUrl}/api/v1/config/organization`, {
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect(sellerReadOrgRes.status).toBe(403);

    const sellerReadReportRes = await fetch(`${baseUrl}/api/v1/reports/cash-today`, {
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect(sellerReadReportRes.status).toBe(403);

    // 6. Update Seller role -> Cashier, verify audit log, revert via Deshacer -> returns to Seller
    const promoteRes = await fetch(`${baseUrl}/api/v1/config/users/${createdSeller.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'cashier',
        reason: 'Cubre turno de caja',
      }),
    });
    expect(promoteRes.status).toBe(200);
    const promoted = (await promoteRes.json()) as { role: string; roleLabel: string };
    expect(promoted.role).toBe('cashier');
    expect(promoted.roleLabel).toBe('Cajero');

    const { pool: auditPool, db: auditDb } = createDb(appUserUrl);
    let roleAuditId = '';
    try {
      const latestAudit = await withOrganization(auditDb, seed.orgB.id, async (tx) =>
        tx
          .select()
          .from(configAuditLog)
          .where(eq(configAuditLog.entityType, 'user_membership'))
          .orderBy(desc(configAuditLog.changedAt))
          .limit(1),
      );
      expect(latestAudit[0]?.action).toBe('update');
      roleAuditId = latestAudit[0]?.id ?? '';
    } finally {
      await auditPool.end();
    }
    expect(roleAuditId).toBeTruthy();

    const revertRes = await fetch(`${baseUrl}/api/v1/config/audit-log/${roleAuditId}/revert`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason: 'Volver a Vendedor' }),
    });
    expect(revertRes.status).toBe(200);

    const usersAfterRevertRes = await fetch(`${baseUrl}/api/v1/config/users`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(usersAfterRevertRes.status).toBe(200);
    const usersAfterRevert = (await usersAfterRevertRes.json()) as {
      items: Array<{ id: string; role: string; isActive: boolean }>;
    };
    const revertedSeller = usersAfterRevert.items.find((u) => u.id === createdSeller.id);
    expect(revertedSeller?.role).toBe('seller');

    // 7. Deactivate user -> revokes active sessions and blocks /api/v1/me with 403 even after re-sign-in
    const deactivateRes = await fetch(`${baseUrl}/api/v1/config/users/${createdSeller.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isActive: false }),
    });
    expect(deactivateRes.status).toBe(200);
    const deactivated = (await deactivateRes.json()) as { isActive: boolean };
    expect(deactivated.isActive).toBe(false);

    const oldTokenMeRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenSellerB}` },
    });
    expect([401, 403]).toContain(oldTokenMeRes.status);

    const freshDisabledToken = await signInBearer(baseUrl, sellerEmail, 'Vendedor1234!');
    const disabledMeRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${freshDisabledToken}` },
    });
    expect(disabledMeRes.status).toBe(403);

    // Preserves history: user stays listed as Desactivado and sale stays intact
    const salesBRes = await fetch(`${baseUrl}/api/v1/sales`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(salesBRes.status).toBe(200);
    const salesB = (await salesBRes.json()) as { items: Array<{ total: string }> };
    expect(salesB.items.some((s) => s.total === '35.00')).toBe(true);

    // 8. Self/last-admin guardrails
    const usersBList = (await (
      await fetch(`${baseUrl}/api/v1/config/users`, {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      })
    ).json()) as { items: Array<{ id: string; isCurrentUser: boolean }> };
    const selfAdmin = usersBList.items.find((u) => u.isCurrentUser);
    expect(selfAdmin).toBeTruthy();

    const selfDeactivateRes = await fetch(`${baseUrl}/api/v1/config/users/${selfAdmin?.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isActive: false }),
    });
    expect(selfDeactivateRes.status).toBe(400);

    const selfDemoteRes = await fetch(`${baseUrl}/api/v1/config/users/${selfAdmin?.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: 'seller' }),
    });
    expect(selfDemoteRes.status).toBe(400);

    // 9. Accountant read-only on /api/v1/config/users
    const accountantUsersRes = await fetch(`${baseUrl}/api/v1/config/users`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantUsersRes.status).toBe(200);
    const accountantUsers = (await accountantUsersRes.json()) as {
      canManage: boolean;
      items: Array<{ email: string }>;
    };
    expect(accountantUsers.canManage).toBe(false);

    const accountantCreateUserRes = await fetch(`${baseUrl}/api/v1/config/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Intento Contador',
        email: 'intento@elsol.pe',
        password: 'Password123!',
        role: 'seller',
      }),
    });
    expect(accountantCreateUserRes.status).toBe(403);

    // 10. Multi-org isolation: orgA admin cannot see orgB users or patch orgB member
    const usersARes = await fetch(`${baseUrl}/api/v1/config/users`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(usersARes.status).toBe(200);
    const usersA = (await usersARes.json()) as { items: Array<{ id: string; email: string }> };
    expect(usersA.items.some((u) => u.email === sellerEmail)).toBe(false);

    const crossOrgPatchRes = await fetch(`${baseUrl}/api/v1/config/users/${createdSeller.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: 'cashier' }),
    });
    expect(crossOrgPatchRes.status).toBe(404);
  });
});
