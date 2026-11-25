import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import {
  installRecommendationFixture,
  recommendationTitle,
  resumeQuote,
  jobQuote,
} from './recommendation-fixture';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CANDIDATE_EMAIL = 'candidate@hiresense.life';
const RECRUITER_EMAIL = 'recruiter@hiresense.life';
const ADMIN_EMAIL = 'admin@hiresense.life';
const PASSWORD = 'Password123!';
const MOBILE_WIDTHS = [360, 390, 430, 768] as const;

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    {
      name: 'NEXT_LOCALE',
      value: 'en',
      domain: 'localhost',
      path: '/',
    },
  ]);
});
function runApiPrismaScript(script: string) {
  const apiDir = path.resolve(__dirname, '../../api');
  const tsNodeBin = path.resolve(apiDir, 'node_modules/ts-node/dist/bin.js');
  const scopedEnvBin = path.resolve(apiDir, '../../scripts/run-scoped-env.mjs');
  const result = spawnSync(
    process.execPath,
    [scopedEnvBin, 'ops', '--', process.execPath, tsNodeBin, '--transpile-only', script],
    { cwd: apiDir, encoding: 'utf8' },
  );
  if (result.status !== 0)
    throw new Error(`Prisma QA script ${script} failed.\n${result.stdout}\n${result.stderr}`);
}

function captureRuntimeIssues(page: Page) {
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && response.status() !== 404)
      issues.push(`http ${response.status()}: ${response.url()}`);
  });
  page.on('console', (message) => {
    const text = message.text();
    if (
      message.type() === 'error' &&
      !text.includes('Failed to load resource: the server responded with a status of 404')
    )
      issues.push(`console error: ${text}`);
    if (message.type() === 'warning' && /Base UI:|native\s+<button>|expected a native/i.test(text))
      issues.push(`console warning: ${text}`);
  });
  return issues;
}

async function login(page: Page, email: string, expectedPath: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => url.pathname === expectedPath);
}

async function settle(page: Page) {
  await expect(page.locator('main').first()).toBeVisible();
  await page.waitForTimeout(150);
}

async function expectNoViewportOverflow(page: Page, label: string) {
  const result = await page.evaluate(() => {
    const viewport = window.innerWidth;
    const rootWidth = document.documentElement.scrollWidth;
    const bodyWidth = document.body.scrollWidth;
    const offenders = [...document.querySelectorAll<HTMLElement>('body *')]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          tag: element.tagName.toLowerCase(),
          slot: element.dataset.slot ?? '',
          text: (element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          width: Math.round(rect.width),
        };
      })
      .filter((item) => item.width > 0 && (item.left < -1 || item.right > viewport + 1))
      .slice(0, 8);
    return { viewport, rootWidth, bodyWidth, offenders };
  });
  expect(
    result.rootWidth - result.viewport,
    `${label}: root overflow ${JSON.stringify(result.offenders)}`,
  ).toBeLessThanOrEqual(1);
  expect(
    result.bodyWidth - result.viewport,
    `${label}: body overflow ${JSON.stringify(result.offenders)}`,
  ).toBeLessThanOrEqual(1);
}

async function expectMobileSidebar(page: Page) {
  const trigger = page.locator('header').getByRole('button', { name: 'Toggle Sidebar' });
  await expect(trigger).toBeVisible();
  const box = await trigger.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(32);
  expect(box!.height).toBeGreaterThanOrEqual(32);
  await trigger.click();
  await expect(page.locator('[data-slot="sidebar"]').last()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
}

async function auditRoutes(page: Page, role: string, routes: string[]) {
  for (const path of routes) {
    await page.goto(path);
    await settle(page);
    await expectNoViewportOverflow(page, `${role} ${path}`);
  }
}

test.describe.configure({ mode: 'serial' });

for (const width of MOBILE_WIDTHS) {
  test(`candidate core is usable at ${width}px`, async ({ page }) => {
    const issues = captureRuntimeIssues(page);
    await page.setViewportSize({ width, height: 844 });
    await login(page, CANDIDATE_EMAIL, '/candidate');
    await expectMobileSidebar(page);
    await auditRoutes(page, 'candidate', [
      '/candidate',
      '/candidate/profile',
      '/candidate/resumes',
      '/candidate/saved-jobs',
      '/candidate/applications',
    ]);
    expect(issues).toEqual([]);
  });

  test(`recruiter core is usable at ${width}px`, async ({ page }) => {
    const issues = captureRuntimeIssues(page);
    await page.setViewportSize({ width, height: 844 });
    await login(page, RECRUITER_EMAIL, '/recruiter');
    await expectMobileSidebar(page);
    await page.goto('/recruiter/companies');
    await settle(page);
    await expectNoViewportOverflow(page, `recruiter companies ${width}`);
    const companyLink = page.getByRole('link', { name: /HireSense Demo Co/ }).first();
    await expect(companyLink).toBeVisible();
    await companyLink.click();
    await page.waitForURL(/\/recruiter\/companies\/[^/]+$/);
    const companyPath = new URL(page.url()).pathname;
    await auditRoutes(page, 'recruiter', [
      companyPath,
      `${companyPath}/jobs`,
      `${companyPath}/analytics`,
    ]);
    expect(issues).toEqual([]);
  });

  test(`admin operations are usable at ${width}px`, async ({ page }) => {
    const issues = captureRuntimeIssues(page);
    await page.setViewportSize({ width, height: 844 });
    await login(page, ADMIN_EMAIL, '/admin');
    await expectMobileSidebar(page);
    await auditRoutes(page, 'admin', [
      '/admin',
      '/admin/users',
      '/admin/companies',
      '/admin/jobs',
      '/admin/applications',
      '/admin/ai-runs',
      '/admin/audit-events',
    ]);
    expect(issues).toEqual([]);
  });
}

test('workspace dark mode stays overflow-safe on mobile', async ({ page }) => {
  const issues = captureRuntimeIssues(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await auditRoutes(page, 'candidate dark', ['/candidate', '/candidate/recommendations']);
  expect(issues).toEqual([]);
});

test('matching ranking and interview workflow stay usable on mobile', async ({ page }) => {
  runApiPrismaScript('prisma/qa-ranking.ts');
  const issues = captureRuntimeIssues(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, RECRUITER_EMAIL, '/recruiter');
  await page.goto('/recruiter/companies');
  const companyLink = page.getByRole('link', { name: /HireSense Demo Co/ }).first();
  await expect(companyLink).toBeVisible();
  await companyLink.click();
  await page.waitForURL(/\/recruiter\/companies\/[^/]+$/);
  const companyPath = new URL(page.url()).pathname;
  await page.goto(`${companyPath}/jobs`);
  const jobRow = page.getByRole('row').filter({ hasText: 'Full-stack Engineer' }).last();
  await jobRow.getByRole('button', { name: 'Manage' }).click();
  await page.waitForURL(/\/recruiter\/companies\/[^/]+\/jobs\/[^/]+$/);
  await page.getByRole('button', { name: 'View applicants' }).click();
  await expect(page.getByRole('heading', { name: 'Applicants' })).toBeVisible();
  await page.getByRole('button', { name: 'Review applicant' }).click();
  await page.waitForURL(/\/recruiter\/companies\/[^/]+\/applications\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'An Nguyen' })).toBeVisible();
  await expect(page.getByLabel('Starts')).toBeVisible();
  await expect(page.getByLabel('Ends')).toBeVisible();
  await expect(page.getByText('Overall match')).toBeVisible();
  await expect(page.getByText('Requirement evidence', { exact: true })).toBeVisible();
  await expectNoViewportOverflow(page, 'recruiter application detail');
  await page.getByRole('button', { name: 'Back to applicants' }).click();
  await page.waitForURL(/\/recruiter\/companies\/[^/]+\/jobs\/[^/]+\/applications$/);
  await page.getByLabel('Sort applicants').click();
  await page.getByRole('option', { name: 'Match score: high to low' }).click();
  await expect(page.getByText('Decision-support ranking')).toBeVisible();
  await expect(page.getByLabel(/Match score/).first()).toBeVisible();
  await expectNoViewportOverflow(page, 'recruiter applicant ranking');
  expect(issues).toEqual([]);
});

test('candidate explainability and recommendations stay usable on mobile', async ({ page }) => {
  await installRecommendationFixture(page);
  const issues = captureRuntimeIssues(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await page.goto('/candidate/applications');
  await page.getByRole('button', { name: 'View application' }).first().click();
  await page.waitForURL(/\/candidate\/applications\/[^/]+$/);
  await expect(page.getByText('Overall match')).toBeVisible();
  await expect(page.getByText('Requirement evidence', { exact: true })).toBeVisible();
  await expect(page.getByText('Interviews', { exact: true })).toBeVisible();
  await expect(page.getByText('Activity', { exact: true })).toBeVisible();
  await expectNoViewportOverflow(page, 'candidate application explainability');
  await page.goto('/candidate/recommendations');
  await expect(page.getByText(recommendationTitle, { exact: true })).toBeVisible();
  await expect(page.getByText(resumeQuote, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(jobQuote, { exact: true }).first()).toBeVisible();
  await expectNoViewportOverflow(page, 'candidate recommendations');
  expect(issues).toEqual([]);
});
