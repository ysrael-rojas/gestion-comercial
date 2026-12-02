import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { bearer, organization } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/node-postgres';

const dummyDb = drizzle.mock();

/**
 * Instancia usada exclusivamente por la CLI de Better Auth (`auth generate`)
 * para generar `src/schema/auth.ts` con los plugins `organization` y `bearer`
 * e IDs UUID compatibles con `organizations.auth_organization_id`.
 */
export const auth = betterAuth({
  database: drizzleAdapter(dummyDb, {
    provider: 'pg',
  }),
  emailAndPassword: {
    enabled: true,
  },
  advanced: {
    database: {
      generateId: 'uuid',
    },
  },
  plugins: [organization(), bearer()],
});
