import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const envFilePath = process.env.HIRESENSE_NOTIFICATIONS_QA_ENV_FILE;
if (!envFilePath || !existsSync(envFilePath)) {
  throw new Error('HIRESENSE_NOTIFICATIONS_QA_ENV_FILE must identify an existing QA env file');
}

const webPort = process.env.NOTIFICATIONS_QA_WEB_PORT
  ? Number(process.env.NOTIFICATIONS_QA_WEB_PORT)
  : 3300;
const apiPort = process.env.NOTIFICATIONS_QA_API_PORT
  ? Number(process.env.NOTIFICATIONS_QA_API_PORT)
  : 4300;
const resolvedEnvFile = resolve(envFilePath);

export default defineConfig({
  testDir: './e2e',
  testMatch: /recruitment-notifications\.spec\.ts$/,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  outputDir: '../../.local/qa/playwright-notifications-results',
  reporter: [['line']],
  use: {
    baseURL: `http://localhost:${webPort}`,
    channel: 'chrome',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `node ../../scripts/run-scoped-env.mjs api --env-file "${resolvedEnvFile}" -- pnpm --filter @hiresense/api start:prod`,
      url: `http://127.0.0.1:${apiPort}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `node ../../scripts/run-scoped-env.mjs web --env-file "${resolvedEnvFile}" -- pnpm --filter @hiresense/web start`,
      url: `http://localhost:${webPort}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
