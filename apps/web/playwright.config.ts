import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.WEB_TEST_PORT ?? 3000);
const baseURL = process.env.WEB_TEST_URL ?? `http://localhost:${port}`;
const dbUrl =
  process.env.DATABASE_URL ??
  'postgresql://app_user:app_dev_password@localhost:55432/gestion_comercial';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'pnpm --filter @gestion-comercial/api start',
      url: 'http://127.0.0.1:3001/api/v1/health/ready',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NODE_ENV: 'test',
        API_PORT: '3001',
        DATABASE_URL: dbUrl,
        BETTER_AUTH_SECRET:
          process.env.BETTER_AUTH_SECRET ?? 'dev-secret-gestion-comercial-2026-32chars-minimum',
        BETTER_AUTH_URL: baseURL,
        WEB_URL: baseURL,
      },
    },
    {
      command: process.env.CI
        ? 'node scripts/start-standalone.mjs'
        : 'pnpm --filter @gestion-comercial/web dev',
      url: `${baseURL}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(port),
        HOSTNAME: '127.0.0.1',
        API_INTERNAL_URL: 'http://127.0.0.1:3001',
      },
    },
  ],
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
});
