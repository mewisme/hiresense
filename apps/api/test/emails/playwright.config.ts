import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

/**
 * Renders the pre-built email artifacts (pnpm emails:render) in Chromium.
 * No web server, database or provider is involved.
 */
export const QA_DIR = resolve(__dirname, '../../../../.local/qa/emails');

export default defineConfig({
  testDir: __dirname,
  testMatch: 'email-preview.spec.ts',
  outputDir: resolve(QA_DIR, 'test-results'),
  reporter: 'list',
  fullyParallel: true,
  use: { ...devices['Desktop Chrome'] },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
