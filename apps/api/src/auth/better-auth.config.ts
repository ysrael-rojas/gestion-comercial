import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import {
  type AppDatabase,
  account,
  invitation,
  member,
  organization,
  session,
  user,
  verification,
} from '@gestion-comercial/db';
import { betterAuth } from 'better-auth';
import { bearer, organization as organizationPlugin } from 'better-auth/plugins';

const authTables = {
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
};

export function createBetterAuth(db: AppDatabase) {
  const webUrl = process.env.WEB_URL ?? 'http://localhost:3000';
  const authUrl = process.env.BETTER_AUTH_URL ?? 'http://localhost:3000';
  const apiUrl = `http://localhost:${process.env.API_PORT ?? '3001'}`;
  const origins = Array.from(new Set([webUrl, authUrl, apiUrl, 'http://127.0.0.1:3000']));

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authTables,
    }),
    secret: process.env.BETTER_AUTH_SECRET ?? 'dev-secret-gestion-comercial-2026-32chars-minimum',
    baseURL: authUrl,
    trustedOrigins: origins,
    emailAndPassword: {
      enabled: true,
    },
    advanced: {
      database: {
        generateId: 'uuid',
      },
    },
    plugins: [organizationPlugin(), bearer()],
  });
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;
