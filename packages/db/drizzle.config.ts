import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema/auth.ts',
    './src/schema/organizations.ts',
    './src/schema/voucher-series.ts',
    './src/schema/tax-rates.ts',
    './src/schema/legal-thresholds.ts',
    './src/schema/config-audit-log.ts',
  ],
  out: './drizzle',
  dbCredentials: {
    url:
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgresql://postgres:postgres_dev_password@localhost:55432/gestion_comercial',
  },
  strict: true,
  verbose: true,
});
