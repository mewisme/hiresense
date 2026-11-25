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
const ADMIN_EMAIL = 'qa-admin@hiresense.life';
const ADMIN_TARGET_EMAIL = 'qa-admin-target@hiresense.life';
const PASSWORD = 'Password123!';
const DESKTOP_WIDTHS = [1024, 1280, 1440, 1600, 1920];

test.describe.configure({ mode: 'serial' });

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

function seedDemo() {
  runApiPrismaScript('prisma/seed.ts');
  runApiPrismaScript('prisma/qa-admin.ts');
}

async function login(page: Page, email: string, expectedPath: string) {
  page.on('pageerror', (error) =>
    console.error(`[browser pageerror] ${error.stack ?? error.message}`),
  );
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !message.text().includes('Failed to load resource: the server responded with a status of 404')
    )
      console.error(`[browser console] ${message.text()}`);
  });
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: /(Sign in|Đăng nhập)/i }).click();
  await page.waitForURL((url) => url.pathname === expectedPath);
}

async function expectDesktopLayout(page: Page) {
  await expect(page.locator('[data-slot="sidebar"]')).toBeVisible();
  await expect(page.locator('header').first()).toBeVisible();
  await expect(page.locator('main').first()).toBeVisible();
  const metrics = await page.evaluate(() => {
    const root = document.documentElement;
    const body = document.body;
    const sidebar = document.querySelector('[data-slot="sidebar"]');
    const main = document.querySelector('main');
    const header = document.querySelector('header');
    const rect = (element: Element | null) =>
      element ? element.getBoundingClientRect().toJSON() : null;
    return {
      viewportWidth: window.innerWidth,
      rootClientWidth: root.clientWidth,
      rootScrollWidth: root.scrollWidth,
      bodyScrollWidth: body.scrollWidth,
      sidebar: rect(sidebar),
      main: rect(main),
      header: rect(header),
    };
  });
  expect(metrics.rootScrollWidth - metrics.rootClientWidth).toBeLessThanOrEqual(1);
  expect(metrics.bodyScrollWidth - metrics.viewportWidth).toBeLessThanOrEqual(1);
  expect(metrics.sidebar).not.toBeNull();
  expect(metrics.main).not.toBeNull();
  expect(metrics.header).not.toBeNull();
  expect(metrics.main.width).toBeGreaterThan(600);
  expect(metrics.header.width).toBeGreaterThan(600);
}

async function openCandidateApplication(page: Page) {
  await page.getByRole('link', { name: 'Applications' }).first().click();
  await page.waitForURL('/candidate/applications');
  const row = page.getByRole('row').filter({ hasText: 'Full-stack Engineer' }).last();
  await expect(row).toContainText('HireSense Demo Co');
  await row.getByRole('button', { name: 'View' }).click();
  await page.waitForURL(/\/candidate\/applications\/[^/]+$/);
}

async function openRecruiterApplicants(page: Page) {
  await page.getByRole('link', { name: 'Companies' }).first().click();
  await page.waitForURL('/recruiter/companies');
  await page.getByRole('link', { name: /HireSense Demo Co/ }).click();
  await page.getByRole('link', { name: 'Jobs' }).first().click();
  const jobRow = page.getByRole('row').filter({ hasText: 'Full-stack Engineer' }).last();
  await jobRow.getByRole('button', { name: 'Manage' }).click();
  await page.getByRole('button', { name: 'View applicants' }).click();
  await expect(page.getByRole('heading', { name: 'Applicants' })).toBeVisible();
}

async function openRecruiterApplication(page: Page) {
  await openRecruiterApplicants(page);
  const applicantRow = page.getByRole('row').filter({ hasText: 'An Nguyen' }).last();
  await applicantRow.getByRole('button', { name: 'Review' }).click();
  await page.waitForURL(/\/recruiter\/companies\/[^/]+\/applications\/[^/]+$/);
}

test.beforeAll(() => seedDemo());

test('candidate happy path reaches seeded application before analysis', async ({ page }) => {
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await expect(page.getByRole('heading', { name: 'Welcome, An Nguyen' })).toBeVisible();
  await expectDesktopLayout(page);
  await page.getByRole('link', { name: 'Jobs' }).first().click();
  await expect(page.getByRole('heading', { name: 'Find your next opportunity' })).toBeVisible();
  await page.getByRole('link', { name: /Full-stack Engineer/ }).click();
  await expect(page.getByRole('heading', { name: 'Full-stack Engineer' })).toBeVisible();
  await expect(page.getByText('Demo CV · v1')).toBeVisible();
  await page.goto('/candidate/resumes');
  await expect(page.getByRole('heading', { name: 'Resumes' })).toBeVisible();
  await expect(page.getByText('Demo CV', { exact: true })).toBeVisible();
  await openCandidateApplication(page);
  await expect(page.getByText('Applied', { exact: true })).toBeVisible();
  await expect(page.getByText('No analysis result yet')).toBeVisible();
  await expect(page.getByText('Interviews', { exact: true })).toBeVisible();
  await expect(page.getByText('Activity', { exact: true })).toBeVisible();
  await expectDesktopLayout(page);
});

test('candidate receives grounded job recommendations from a known resume context', async ({
  page,
}) => {
  await installRecommendationFixture(page);
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await page.goto('/candidate/recommendations');
  await page.waitForURL('/candidate/recommendations');
  await expect(page.getByRole('heading', { name: 'Recommendations' })).toBeVisible();
  const recommendation = page
    .getByText(recommendationTitle, { exact: true })
    .locator('xpath=ancestor::*[@data-slot="card"][1]');
  await expect(recommendation).toBeVisible();
  await expect(recommendation.getByText(resumeQuote, { exact: true }).first()).toBeVisible();
  await expect(recommendation.getByText(jobQuote, { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Resume 2026 · v2')).toBeVisible();
  await expect(recommendation.locator('a[href*="/jobs/"]')).toHaveAttribute(
    'href',
    '/jobs/job-rec-1',
  );
  await page.getByRole('button', { name: 'Location' }).click();
  await page.getByRole('option', { name: /Hà Nội/ }).click();
  await page.getByRole('button', { name: 'Update' }).click();
  await expect(page.getByText(recommendationTitle, { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByText(recommendationTitle, { exact: true })).toBeVisible();
  await expectDesktopLayout(page);
});

test('recruiter happy path runs analysis and advances stage', async ({ page }) => {
  await login(page, RECRUITER_EMAIL, '/recruiter');
  await expect(page.getByRole('heading', { name: 'Welcome, Lan Recruiter' })).toBeVisible();
  await openRecruiterApplication(page);
  await expect(page.getByRole('heading', { name: 'An Nguyen' })).toBeVisible();
  await expect(page.getByText('Applied', { exact: true })).toBeVisible();
  await expect(page.getByText('Interviews', { exact: true })).toBeVisible();
  await expect(page.getByText('Activity', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Starts')).toBeVisible();
  await expect(page.getByLabel('Ends')).toBeVisible();
  await expectDesktopLayout(page);
  await page.getByRole('button', { name: 'Run analysis' }).first().click();
  await expect(page.getByText('Overall match')).toBeVisible();
  await expect(page.getByText('Requirement evidence', { exact: true })).toBeVisible();
  await expect(page.getByText('Analysis complete')).toBeVisible();
  await page.getByLabel('Next stage').click();
  await page.getByRole('option', { name: 'Screening' }).click();
  await page.getByRole('button', { name: 'Update stage' }).click();
  await expect(page.getByText('Stage updated')).toBeVisible();
  await expect(page.getByText('Screening', { exact: true }).first()).toBeVisible();
});

test('recruiter can prioritize applicants by current match score without losing manual workflow', async ({
  page,
}) => {
  runApiPrismaScript('prisma/qa-ranking.ts');
  await login(page, RECRUITER_EMAIL, '/recruiter');
  await openRecruiterApplicants(page);
  await page.getByLabel('Sort applicants').click();
  await page.getByRole('option', { name: 'Match score: high to low' }).click();
  await expect(page.getByText('Decision-support ranking')).toBeVisible();
  const applicantRow = page.getByRole('row').filter({ hasText: 'An Nguyen' }).last();
  await expect(applicantRow.getByLabel(/Match score/)).toBeVisible();
  await expect(applicantRow.getByRole('button', { name: 'Review' })).toBeVisible();
  await expectDesktopLayout(page);
});

test('candidate sees recruiter-updated stage and explainable result', async ({ page }) => {
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await openCandidateApplication(page);
  await expect(page.getByText('Screening', { exact: true })).toBeVisible();
  await expect(page.getByText('Overall match')).toBeVisible();
  await expect(page.getByText('Score breakdown')).toBeVisible();
  await expect(page.getByText('Requirement evidence', { exact: true })).toBeVisible();
  await expectDesktopLayout(page);
});

test('recruiter updates a multi-industry company profile', async ({ page }) => {
  await login(page, RECRUITER_EMAIL, '/recruiter');
  await page.getByRole('link', { name: 'Companies' }).first().click();
  await page.waitForURL('/recruiter/companies');
  await page.getByRole('link', { name: /HireSense Demo Co/ }).click();
  await expect(page.getByRole('heading', { name: 'HireSense Demo Co' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await page.getByLabel('Headquarters address').fill('Ho Chi Minh City, Vietnam');
  await page.getByLabel('Company size minimum').fill('50');
  await page.getByLabel('Company size maximum').fill('200');
  await page.getByLabel('Industries').fill('Financial Services');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByLabel('Industries').fill('Technology');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Company updated')).toBeVisible();
  await expect(page.getByText('Financial Services', { exact: true })).toBeVisible();
  await expect(page.getByText('Technology', { exact: true })).toBeVisible();
  await expect(page.getByText('50–200 employees')).toBeVisible();
  await expectDesktopLayout(page);
});

test('desktop sidebar collapse and keyboard shortcut preserve layout', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await login(page, CANDIDATE_EMAIL, '/candidate');
  const sidebar = page.locator('[data-slot="sidebar"]').first();
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  await page.locator('header').getByRole('button', { name: 'Toggle Sidebar' }).click();
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  await expectDesktopLayout(page);
  await page.keyboard.press('Control+b');
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  await expectDesktopLayout(page);
});

test('candidate dark theme checkpoint 1440px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await page.locator('[data-slot="sidebar-footer"]').getByRole('button').first().click();
  await page.getByRole('menuitem', { name: 'Dark theme' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expectDesktopLayout(page);
  await expect(page).toHaveScreenshot('candidate-overview-dark-1440.png', {
    animations: 'disabled',
    fullPage: true,
  });
});

for (const width of DESKTOP_WIDTHS) {
  test(`candidate desktop checkpoint ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await login(page, CANDIDATE_EMAIL, '/candidate');
    await expectDesktopLayout(page);
    await expect(page).toHaveScreenshot(`candidate-overview-${width}.png`, {
      animations: 'disabled',
      fullPage: true,
    });
  });

  test(`recruiter desktop checkpoint ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await login(page, RECRUITER_EMAIL, '/recruiter');
    await expectDesktopLayout(page);
    await expect(page).toHaveScreenshot(`recruiter-overview-${width}.png`, {
      animations: 'disabled',
      fullPage: true,
    });
  });
}

test('matching detail visual checkpoint 1440px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, CANDIDATE_EMAIL, '/candidate');
  await openCandidateApplication(page);
  await expectDesktopLayout(page);
  const completedCard = page
    .getByText('Completed', { exact: true })
    .locator('xpath=ancestor::*[@data-slot="card"][1]');
  const activityCard = page
    .getByText('Activity', { exact: true })
    .locator('xpath=ancestor::*[@data-slot="card"][1]');
  await expect(page).toHaveScreenshot('candidate-matching-1440.png', {
    animations: 'disabled',
    fullPage: true,
    mask: [completedCard, activityCard],
  });
});

test('recruiter analytics exposes company-scoped operational signals and actions', async ({
  page,
}) => {
  runApiPrismaScript('prisma/qa-ranking.ts');
  runApiPrismaScript('prisma/qa-analytics.ts');
  await login(page, RECRUITER_EMAIL, '/recruiter');
  await page.getByRole('link', { name: 'Companies' }).first().click();
  await page.waitForURL('/recruiter/companies');
  await page.getByRole('link', { name: /HireSense Demo Co/ }).click();
  await page.getByRole('link', { name: 'Analytics' }).click();
  await page.waitForURL(/\/recruiter\/companies\/[^/]+\/analytics$/);
  await expect(page.getByRole('heading', { name: 'Recruiting analytics' })).toBeVisible();
  await expect(page.getByText('Active jobs', { exact: true })).toBeVisible();
  await expect(page.getByText('Applications received', { exact: true })).toBeVisible();
  await expect(page.getByText('Recruitment stages', { exact: true })).toBeVisible();
  await expect(page.getByText('Match analysis coverage', { exact: true })).toBeVisible();
  await expect(page.getByText('Common missing requirements', { exact: true })).toBeVisible();
  await expect(page.getByText('TypeScript', { exact: true })).toBeVisible();
  await expect(page.getByText('Processing reliability', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'Job intelligence' })).toContainText('1');
  await expect(page.getByRole('row').filter({ hasText: 'Candidate matching' })).toContainText('1');
  await expect(page.getByText(/Aggregate-only; no candidate identity is returned/)).toBeVisible();
  await page.getByLabel('Analytics window').click();
  await page.getByRole('option', { name: 'Last 7 days' }).click();
  await expect(page.getByText(/Window: 7 calendar days/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review jobs' })).toBeVisible();
  await expectDesktopLayout(page);
});

test('admin operates account controls and sees the audit trail', async ({ page }) => {
  await login(page, ADMIN_EMAIL, '/admin');
  await expect(page.getByRole('heading', { name: 'Admin overview' })).toBeVisible();
  await expectDesktopLayout(page);

  await page.getByRole('link', { name: 'Users' }).first().click();
  await page.waitForURL('/admin/users');
  const targetRow = page.getByRole('row').filter({ hasText: ADMIN_TARGET_EMAIL }).last();
  await expect(targetRow).toContainText('ACTIVE');
  await targetRow.getByRole('button', { name: 'Disable' }).click();
  await page.getByLabel('Disable reason').fill('Playwright account suspension');
  await page.getByRole('button', { name: 'Confirm disable' }).click();
  await expect(targetRow).toContainText('DISABLED');

  await targetRow.getByRole('button', { name: 'Enable' }).click();
  await page.getByLabel('Enable reason').fill('Playwright account restore');
  await page.getByRole('button', { name: 'Confirm enable' }).click();
  await expect(targetRow).toContainText('ACTIVE');

  await page.getByRole('link', { name: 'Companies' }).first().click();
  await page.waitForURL('/admin/companies');
  await expect(page.getByRole('heading', { name: 'Companies' })).toBeVisible();
  await page.getByRole('link', { name: 'AI runs' }).first().click();
  await page.waitForURL('/admin/ai-runs');
  await expect(page.getByRole('heading', { name: 'AI runs' })).toBeVisible();

  await page.getByRole('link', { name: 'Audit log' }).first().click();
  await page.waitForURL('/admin/audit-events');
  await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible();
  await expect(page.getByText('ADMIN_USER_ENABLED').first()).toBeVisible();
  await expect(page.getByText('Playwright account restore').first()).toBeVisible();
  await expectDesktopLayout(page);
});
