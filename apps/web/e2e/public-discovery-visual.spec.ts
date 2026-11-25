import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

interface PublicJobsResponse {
  items: Array<{ id: string }>;
}

interface PublicCompaniesResponse {
  items: Array<{ id: string }>;
}

async function fixture(request: APIRequestContext) {
  const [jobsResponse, companiesResponse] = await Promise.all([
    request.get('http://localhost:4000/api/jobs?limit=1'),
    request.get('http://localhost:4000/api/public/companies?limit=1'),
  ]);
  expect(jobsResponse.ok()).toBeTruthy();
  expect(companiesResponse.ok()).toBeTruthy();
  const jobs = (await jobsResponse.json()) as PublicJobsResponse;
  const companies = (await companiesResponse.json()) as PublicCompaniesResponse;
  expect(jobs.items[0]).toBeTruthy();
  expect(companies.items[0]).toBeTruthy();
  return { jobId: jobs.items[0]!.id, companyId: companies.items[0]!.id };
}

async function readyForScreenshot(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}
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

test('public discovery desktop visual checkpoint', async ({ page, request }) => {
  const { jobId, companyId } = await fixture(request);
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const [name, path] of [
    ['public-home-1440.png', '/'],
    ['public-jobs-1440.png', '/jobs'],
    ['public-job-detail-1440.png', `/jobs/${jobId}`],
    ['public-company-detail-1440.png', `/companies/${companyId}`],
  ] as const) {
    await page.goto(path);
    await readyForScreenshot(page);
    await expect(page).toHaveScreenshot(name, {
      animations: 'disabled',
      caret: 'hide',
      fullPage: false,
    });
  }
});

test('public jobs mobile visual checkpoint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/jobs');
  await readyForScreenshot(page);
  await expect(page).toHaveScreenshot('public-jobs-390.png', {
    animations: 'disabled',
    caret: 'hide',
    fullPage: false,
  });
});
