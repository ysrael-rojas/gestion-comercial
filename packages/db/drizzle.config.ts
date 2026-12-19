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
    './src/schema/accounts.ts',
    './src/schema/ledger-enums.ts',
    './src/schema/cash-sessions.ts',
    './src/schema/cash-adjustments.ts',
    './src/schema/ledger-entries.ts',
    './src/schema/counterparties.ts',
    './src/schema/sales.ts',
    './src/schema/purchases.ts',
    './src/schema/payment-enums.ts',
    './src/schema/payment-method-configs.ts',
    './src/schema/payment-obligations.ts',
    './src/schema/payment-receipts.ts',
    './src/schema/payments.ts',
    './src/schema/payment-allocations.ts',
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
