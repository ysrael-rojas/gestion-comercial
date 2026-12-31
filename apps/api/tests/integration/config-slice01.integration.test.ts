import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { configAuditLog, createDb, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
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

describe('Slice 01 integration: Configuración (Mi empresa, Comprobantes, Impuestos, Auditoría)', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
  let tokenAdminB: string;
  let tokenAccountantA: string;
  let tokenSellerA: string;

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
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
    tokenAccountantA = await signInBearer(baseUrl, seed.users.accountantA.email, 'Contador1234!');
    tokenSellerA = await signInBearer(baseUrl, seed.users.sellerA.email, 'Vendedor1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('enforces CASL permissions for Admin, Accountant (read-only), and Seller (blocked)', async () => {
    const accountantReadOrg = await fetch(`${baseUrl}/api/v1/config/organization`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantReadOrg.status).toBe(200);

    const accountantReadSeries = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      headers: { Authorization: `Bearer ${tokenAccountantA}` },
    });
    expect(accountantReadSeries.status).toBe(200);

    const accountantWriteSeries = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAccountantA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F099',
        numberingMode: 'auto',
      }),
    });
    expect(accountantWriteSeries.status).toBe(403);

    for (const path of [
      '/api/v1/config/organization',
      '/api/v1/config/voucher-series',
      '/api/v1/config/tax-rates',
      '/api/v1/config/legal-thresholds',
      '/api/v1/config/audit-log',
    ]) {
      const sellerRes = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${tokenSellerA}` },
      });
      expect(sellerRes.status).toBe(403);
    }
  });

  it('manages voucher series lifecycle, enforces mandatory reason, partial default index, and RLS isolation', async () => {
    // 1. Create manual F001 staying on 42 -> next = 43
    const createF001Res = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '01',
        series: 'f001',
        numberingMode: 'manual',
        lastUsedCorrelativo: 42,
        isDefault: true,
        externalSystem: 'Alegra',
      }),
    });
    expect(createF001Res.status).toBe(201);
    const f001 = (await createF001Res.json()) as {
      id: string;
      series: string;
      lastUsedCorrelativo: number;
      nextCorrelativo: number;
      isDefault: boolean;
      isActive: boolean;
    };
    expect(f001.series).toBe('F001');
    expect(f001.lastUsedCorrelativo).toBe(42);
    expect(f001.nextCorrelativo).toBe(43);
    expect(f001.isDefault).toBe(true);

    // Duplicate F001 returns 409
    const dupRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F001',
        numberingMode: 'auto',
      }),
    });
    expect(dupRes.status).toBe(409);

    // Org B cannot see Org A series nor mutate it
    const orgBListRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(orgBListRes.status).toBe(200);
    const orgBList = (await orgBListRes.json()) as { items: unknown[] };
    expect(orgBList.items).toHaveLength(0);

    const crossTenantPatch = await fetch(`${baseUrl}/api/v1/config/voucher-series/${f001.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        lastUsedCorrelativo: 100,
        reason: 'Intento externo',
      }),
    });
    expect(crossTenantPatch.status).toBe(404);

    // Missing reason when updating lastUsedCorrelativo -> 400 application/problem+json
    const missingReasonPatch = await fetch(`${baseUrl}/api/v1/config/voucher-series/${f001.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ lastUsedCorrelativo: 50 }),
    });
    expect(missingReasonPatch.status).toBe(400);
    expect(missingReasonPatch.headers.get('content-type')).toContain('application/problem+json');

    // Close F001 with reason -> isDefault becomes false, isActive false
    const closeRes = await fetch(`${baseUrl}/api/v1/config/voucher-series/${f001.id}/close`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        reason: 'Migración completada a emisión directa',
      }),
    });
    expect(closeRes.status).toBe(200);
    const closedF001 = (await closeRes.json()) as { isActive: boolean; isDefault: boolean };
    expect(closedF001.isActive).toBe(false);
    expect(closedF001.isDefault).toBe(false);

    // Setting isDefault on closed series returns 409
    const defaultClosedRes = await fetch(`${baseUrl}/api/v1/config/voucher-series/${f001.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ isDefault: true }),
    });
    expect(defaultClosedRes.status).toBe(409);

    // Create F002 starting at 10 -> lastUsed=9, next=10, and F003 overtaking default
    const createF002Res = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F002',
        numberingMode: 'auto',
        startingCorrelativo: 10,
        isDefault: true,
      }),
    });
    expect(createF002Res.status).toBe(201);
    const f002 = (await createF002Res.json()) as {
      id: string;
      lastUsedCorrelativo: number;
      nextCorrelativo: number;
      isDefault: boolean;
    };
    expect(f002.lastUsedCorrelativo).toBe(9);
    expect(f002.nextCorrelativo).toBe(10);
    expect(f002.isDefault).toBe(true);

    // Update F002 lastUsed to 15 with reason, then revert via audit-log
    const adjustRes = await fetch(`${baseUrl}/api/v1/config/voucher-series/${f002.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        lastUsedCorrelativo: 15,
        reason: 'Ajuste por talonario físico',
      }),
    });
    expect(adjustRes.status).toBe(200);

    const auditListRes = await fetch(
      `${baseUrl}/api/v1/config/audit-log?entityType=voucher_series`,
      {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      },
    );
    expect(auditListRes.status).toBe(200);
    const auditList = (await auditListRes.json()) as {
      items: Array<{ id: string; action: string; reason: string | null }>;
    };
    const adjustAudit = auditList.items.find(
      (item) => item.reason === 'Ajuste por talonario físico',
    );
    expect(adjustAudit).toBeDefined();

    // Accountant cannot revert
    const accountantRevert = await fetch(
      `${baseUrl}/api/v1/config/audit-log/${adjustAudit?.id}/revert`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAccountantA}` },
      },
    );
    expect(accountantRevert.status).toBe(403);

    // Admin reverts
    const adminRevert = await fetch(
      `${baseUrl}/api/v1/config/audit-log/${adjustAudit?.id}/revert`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      },
    );
    expect(adminRevert.status).toBe(200);
    const revertEntry = (await adminRevert.json()) as { action: string };
    expect(revertEntry.action).toBe('revert');

    // Second revert on same ID -> 409
    const duplicateRevert = await fetch(
      `${baseUrl}/api/v1/config/audit-log/${adjustAudit?.id}/revert`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      },
    );
    expect(duplicateRevert.status).toBe(409);

    // Verify F002 restored to lastUsedCorrelativo = 9
    const listAfterRevertRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    const listAfterRevert = (await listAfterRevertRes.json()) as {
      items: Array<{ id: string; lastUsedCorrelativo: number; nextCorrelativo: number }>;
    };
    const f002After = listAfterRevert.items.find((item) => item.id === f002.id);
    expect(f002After?.lastUsedCorrelativo).toBe(9);
    expect(f002After?.nextCorrelativo).toBe(10);

    // Verify append-only constraint at DB level for app_user
    const { pool, db } = createDb(appUserUrl);
    try {
      await expect(
        withOrganization(db, seed.orgA.id, async (tx) => {
          await tx.delete(configAuditLog);
        }),
      ).rejects.toThrow();
    } finally {
      await pool.end();
    }
  });

  it('validates RUC updates and serves/versions national tax rates & legal thresholds', async () => {
    const invalidRucRes = await fetch(`${baseUrl}/api/v1/config/organization`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        legalName: 'Bodega El Sol S.A.C.',
        ruc: '20100070971',
        taxRegime: 'mype_tributario',
      }),
    });
    expect(invalidRucRes.status).toBe(400);

    const validOrgRes = await fetch(`${baseUrl}/api/v1/config/organization`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        legalName: 'Bodega El Sol S.A.C.',
        tradeName: 'Bodega El Sol Central',
        ruc: '20100070970',
        taxRegime: 'mype_tributario',
      }),
    });
    expect(validOrgRes.status).toBe(200);

    const ratesRes = await fetch(`${baseUrl}/api/v1/config/tax-rates`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(ratesRes.status).toBe(200);
    const rates = (await ratesRes.json()) as { items: Array<{ rate: string; isActive: boolean }> };
    expect(rates.items.some((r) => r.rate === '0.1800' && r.isActive)).toBe(true);

    const thresholdsRes = await fetch(`${baseUrl}/api/v1/config/legal-thresholds`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    expect(thresholdsRes.status).toBe(200);
    const thresholds = (await thresholdsRes.json()) as {
      items: Array<{ kind: string; amount: string; currency: string; isActive: boolean }>;
    };
    expect(
      thresholds.items.some(
        (t) => t.kind === 'banking_law' && t.currency === 'PEN' && t.amount === '2000.00',
      ),
    ).toBe(true);
    expect(
      thresholds.items.some((t) => t.kind === 'unidentified_boleta' && t.amount === '700.00'),
    ).toBe(true);

    // Version threshold in future closes previous PEN banking_law row for Org A only
    const newThresholdRes = await fetch(`${baseUrl}/api/v1/config/legal-thresholds`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'banking_law',
        amount: '2500.00',
        currency: 'PEN',
        validFrom: '2027-01-01',
        legalReference: 'Simulación norma 2027',
      }),
    });
    expect(newThresholdRes.status).toBe(201);

    // Org B must remain unaffected by Org A's legal threshold change
    const thresholdsBRes = await fetch(`${baseUrl}/api/v1/config/legal-thresholds`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(thresholdsBRes.status).toBe(200);
    const thresholdsB = (await thresholdsBRes.json()) as {
      items: Array<{ kind: string; amount: string; currency: string; isActive: boolean }>;
    };
    expect(
      thresholdsB.items.some(
        (t) => t.kind === 'banking_law' && t.currency === 'PEN' && t.amount === '2500.00',
      ),
    ).toBe(false);
    expect(
      thresholdsB.items.some(
        (t) =>
          t.kind === 'banking_law' && t.currency === 'PEN' && t.amount === '2000.00' && t.isActive,
      ),
    ).toBe(true);

    // Reject unsafe logoUrl schemes (javascript:, data:)
    for (const unsafeLogo of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>']) {
      const badLogoRes = await fetch(`${baseUrl}/api/v1/config/organization`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${tokenAdminA}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          legalName: 'Bodega El Sol S.A.C.',
          ruc: '20100070970',
          taxRegime: 'mype_tributario',
          logoUrl: unsafeLogo,
        }),
      });
      expect(badLogoRes.status).toBe(400);
    }

    // Verify Org A tax rate change does not affect Org B
    const newRateRes = await fetch(`${baseUrl}/api/v1/config/tax-rates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'igv',
        rate: '0.1900',
        validFrom: '2027-01-01',
        legalReference: 'Simulación IGV Org A 2027',
      }),
    });
    expect(newRateRes.status).toBe(201);

    const ratesBRes = await fetch(`${baseUrl}/api/v1/config/tax-rates`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(ratesBRes.status).toBe(200);
    const ratesB = (await ratesBRes.json()) as {
      items: Array<{ rate: string; isActive: boolean }>;
    };
    expect(ratesB.items.some((r) => r.rate === '0.1900')).toBe(false);
    expect(ratesB.items.some((r) => r.rate === '0.1800' && r.isActive)).toBe(true);
  });
});
