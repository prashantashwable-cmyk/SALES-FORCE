import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://aiec:aiec_dev_password@localhost:5432/aiec_test',
      APP_SECRET: 'test-secret-test-secret-test-secret-123',
      STORAGE_DIR: './storage-test',
      RUN_WORKER_IN_PROCESS: 'false',
    },
  },
});
