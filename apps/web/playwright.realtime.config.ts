import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Isolated realtime proof: mock upstream + dev Next on their own ports and dist dir.
// Never starts or contacts the real API, worker, database or Valkey.
const webPort = Number(process.env.REALTIME_WEB_PORT ?? 3002);
const upstreamPort = Number(process.env.REALTIME_UPSTREAM_PORT ?? 4402);
const baseURL = `http://localhost:${webPort}`;
const upstreamURL = `http://127.0.0.1:${upstreamPort}`;

export default defineConfig({
  ...base,
  testDir: './realtime-e2e',
  testMatch: /.*\.spec\.ts$/,
  outputDir: '../../.local/qa/realtime',
  // Cold on-demand compilation of the first page in next dev can exceed the base 60s.
  timeout: 120_000,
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
        NEXT_PUBLIC_REALTIME_URL: `ws://127.0.0.1:${upstreamPort}/api/realtime/ws`,
        NEXT_DIST_DIR: '.next/realtime',
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
