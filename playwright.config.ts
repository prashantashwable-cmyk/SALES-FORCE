import { defineConfig } from '@playwright/test';

/**
 * Browser smoke tests against a real API + PostgreSQL. The web server step rebuilds the dedicated
 * aiec_e2e database (the reset script refuses any other database), loads sample data, and serves
 * the built web app. Run: npm run build && npm run test:e2e
 */
const DB = process.env.E2E_DATABASE_URL ?? 'postgres://aiec:aiec_dev_password@localhost:5432/aiec_e2e';
export const E2E_PASSWORD = 'E2e-Sample-Pass-2026';
const PORT = 4100;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' },
  webServer: {
    command: `cd apps/api && npx tsx scripts/e2e-reset.ts && npx tsx src/server.ts`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { DATABASE_URL: DB, PORT: String(PORT), SAMPLE_PASSWORD: E2E_PASSWORD, STORAGE_DIR: './storage-e2e', NODE_ENV: 'test', RUN_WORKER_IN_PROCESS: 'true' },
  },
});
