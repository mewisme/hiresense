import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const webPort = Number(process.env.STABILITY_WEB_PORT ?? 3001);
const upstreamPort = Number(process.env.STABILITY_UPSTREAM_PORT ?? 4400);
const baseURL = `http://localhost:${webPort}`;
const upstreamURL = `http://127.0.0.1:${upstreamPort}`;

export default defineConfig({
  ...base,
  testDir: './stability-e2e',
  testMatch:
    /(?:personalized-jobs|public-list-query-state|recruiter-analysis-polling|admin-applications-filters|audit-remediation)\.spec\.ts$/,
  outputDir: '../../.local/qa/core-feature-stability',
  use: { ...base.use, baseURL },
  webServer: [
    {
      command: `node stability-e2e/public-stability-upstream.mjs ${upstreamPort}`,
      url: `${upstreamURL}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `pnpm exec next dev --port ${webPort}`,
      url: `${baseURL}/login`,
      env: {
        WEB_API_INTERNAL_URL: upstreamURL,
        NEXT_PUBLIC_API_URL: '',
        NEXT_DIST_DIR: '.next/stability',
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
