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

const DEV_FALLBACK_SECRET = 'dev-secret-gestion-comercial-2026-32chars-minimum';
const MIN_SECRET_LENGTH = 32;

export function resolveBetterAuthSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.BETTER_AUTH_SECRET?.trim();
  const isProduction = env.NODE_ENV === 'production';

  if (secret && secret.length >= MIN_SECRET_LENGTH) {
    return secret;
  }

  if (isProduction) {
    throw new Error(
      `BETTER_AUTH_SECRET es obligatorio en producción y debe tener al menos ${MIN_SECRET_LENGTH} caracteres.`,
    );
  }

  return secret || DEV_FALLBACK_SECRET;
}

export function resolveTrustedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const isProduction = env.NODE_ENV === 'production';
  const configured = [env.WEB_URL, env.BETTER_AUTH_URL]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  if (isProduction) {
    return Array.from(new Set(configured));
  }

  const webUrl = env.WEB_URL?.trim() || 'http://localhost:3000';
  const authUrl = env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000';
  const apiUrl = `http://localhost:${env.API_PORT ?? '3001'}`;
  return Array.from(new Set([webUrl, authUrl, apiUrl, 'http://127.0.0.1:3000']));
}

export function createBetterAuth(db: AppDatabase) {
  const authUrl = process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000';
  const secret = resolveBetterAuthSecret(process.env);
  const origins = resolveTrustedOrigins(process.env);

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authTables,
    }),
    secret,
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
    plugins: [
      organizationPlugin({
        allowUserToCreateOrganization: false,
      }),
      bearer(),
    ],
  });
}

export type BetterAuthInstance = ReturnType<typeof createBetterAuth>;
