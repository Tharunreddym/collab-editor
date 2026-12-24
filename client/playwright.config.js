import { defineConfig } from '@playwright/test';

/** Expects the whole app at E2E_URL, for example from docker compose. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 40_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.E2E_URL || 'http://localhost:5173',
    trace: 'retain-on-failure',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
});
