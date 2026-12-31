import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, organizations, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from '../../src/app.factory.js';
import {
  resolveBetterAuthSecret,
  resolveTrustedOrigins,
} from '../../src/auth/better-auth.config.js';
import { resolveDatabaseUrl } from '../../src/db/database.module.js';

describe('Slice 00 integration: PostgreSQL 18 RLS isolation & Better Auth (cookie + Bearer)', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;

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
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('enforces RLS isolation with NOBYPASSRLS across two organizations', async () => {
    const { pool, db } = createDb(appUserUrl);
    try {
      const withoutContext = await db.select({ id: organizations.id }).from(organizations);
      expect(withoutContext).toHaveLength(0);

      const onlyOrgA = await withOrganization(db, seed.orgA.id, async (tx) =>
        tx.select({ id: organizations.id, ruc: organizations.ruc }).from(organizations),
      );
      expect(onlyOrgA).toEqual([{ id: seed.orgA.id, ruc: seed.orgA.ruc }]);

      const onlyOrgB = await withOrganization(db, seed.orgB.id, async (tx) =>
        tx.select({ id: organizations.id, ruc: organizations.ruc }).from(organizations),
      );
      expect(onlyOrgB).toEqual([{ id: seed.orgB.id, ruc: seed.orgB.ruc }]);
    } finally {
      await pool.end();
    }
  });

  it('returns 200 on /api/v1/health and RFC 9457 problem+json when unauthenticated on /api/v1/me', async () => {
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    expect(healthRes.status).toBe(200);
    const healthBody = (await healthRes.json()) as { status: string; db: string };
    expect(healthBody.status).toBe('ok');
    expect(healthBody.db).toBe('up');

    const unauthRes = await fetch(`${baseUrl}/api/v1/me`);
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get('content-type')).toContain('application/problem+json');
    const problem = (await unauthRes.json()) as { status: number; title: string };
    expect(problem.status).toBe(401);
    expect(typeof problem.title).toBe('string');
  });

  it('authenticates User A and User B by cookie and Bearer token without cross-org leakage', async () => {
    const loginARes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        email: seed.users.adminA.email,
        password: 'Admin1234!',
      }),
    });
    expect(loginARes.status).toBe(200);
    const cookieA = loginARes.headers.getSetCookie()[0]?.split(';')[0];
    const tokenA = loginARes.headers.get('set-auth-token');
    expect(cookieA).toBeTruthy();
    expect(tokenA).toBeTruthy();

    const meCookieARes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Cookie: cookieA ?? '' },
    });
    expect(meCookieARes.status).toBe(200);
    const meCookieA = (await meCookieARes.json()) as {
      organizationId: string;
      organizationName: string;
      role: string;
    };
    expect(meCookieA.organizationId).toBe(seed.orgA.id);
    expect(meCookieA.role).toBe('admin');

    const meBearerARes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(meBearerARes.status).toBe(200);
    const meBearerA = (await meBearerARes.json()) as { organizationId: string };
    expect(meBearerA.organizationId).toBe(seed.orgA.id);

    const loginBRes = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        email: seed.users.adminB.email,
        password: 'Admin1234!',
      }),
    });
    expect(loginBRes.status).toBe(200);
    const tokenB = loginBRes.headers.get('set-auth-token');
    expect(tokenB).toBeTruthy();

    const meBearerBRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(meBearerBRes.status).toBe(200);
    const meBearerB = (await meBearerBRes.json()) as {
      organizationId: string;
      organizationName: string;
    };
    expect(meBearerB.organizationId).toBe(seed.orgB.id);
    expect(meBearerB.organizationId).not.toBe(seed.orgA.id);
  });

  it('blocks public sign-up and direct organization mutations and enforces fail-closed production config', async () => {
    const signUpRes = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        name: 'Intruso',
        email: 'intruso@example.com',
        password: 'Password1234!',
      }),
    });
    expect(signUpRes.status).toBe(403);
    expect(signUpRes.headers.get('content-type')).toContain('application/problem+json');

    const createOrgRes = await fetch(`${baseUrl}/api/auth/organization/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3000',
      },
      body: JSON.stringify({ name: 'Org No Autorizada', slug: 'org-no-autorizada' }),
    });
    expect(createOrgRes.status).toBe(403);

    expect(() => resolveBetterAuthSecret({ NODE_ENV: 'production' })).toThrow(/BETTER_AUTH_SECRET/);
    expect(() =>
      resolveBetterAuthSecret({ NODE_ENV: 'production', BETTER_AUTH_SECRET: 'short' }),
    ).toThrow(/BETTER_AUTH_SECRET/);
    expect(
      resolveBetterAuthSecret({
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: 'a-very-secure-production-secret-at-least-32-chars',
      }),
    ).toBe('a-very-secure-production-secret-at-least-32-chars');

    expect(
      resolveTrustedOrigins({
        NODE_ENV: 'production',
        WEB_URL: 'https://app.elsol.pe',
        BETTER_AUTH_URL: 'https://api.elsol.pe',
      }),
    ).toEqual(['https://app.elsol.pe', 'https://api.elsol.pe']);

    expect(() => resolveDatabaseUrl({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
  });
});
