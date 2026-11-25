import { defineConfig } from '@playwright/test';
import base from './playwright.config';

export default defineConfig({
  ...base,
  testMatch: /(?:audience-boundary|score-presentation|cv-title|cv-job-insights)\.spec\.ts$/,
  webServer: undefined,
  outputDir: '../../.local/qa/frontend-audience-results',
});
