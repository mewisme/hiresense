import { expect, test, type Page } from '@playwright/test';

const companyId = 'company-qa';
const jobId = 'job-qa';
const versionId = 'version-qa';

type JobStatus = 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'CLOSED' | 'ARCHIVED';

async function seedRecruiterSession(page: Page) {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: 'recruiter-qa',
          email: 'recruiter@example.com',
          avatarUrl: null,
          roles: ['RECRUITER'],
          workspaces: ['candidate', 'recruiter'],
        },
        sessionId: 'Session00001',
      }),
    });
  });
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

function captureRuntimeIssues(page: Page) {
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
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

function version(status: 'DRAFT' | 'PUBLISHED') {
  return {
    id: versionId,
    versionNo: 1,
    versionStatus: status,
    title: 'Backend Engineer',
    summary: 'Build reliable backend services.',
    description: 'Build and maintain backend services.',
    responsibilities: null,
    requirements: null,
    benefits: null,
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    experienceMinMonths: 12,
    experienceMaxMonths: 36,
    educationMinDegree: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    applicationDeadline: null,
    locations: [],
    skills: [],
    publishedAt: status === 'PUBLISHED' ? '2026-09-14T00:00:00.000Z' : null,
    createdAt: '2026-09-14T00:00:00.000Z',
  };
}

test('recruiter job lifecycle only exposes valid transitions', async ({ page }) => {
  await seedRecruiterSession(page);
  const issues = captureRuntimeIssues(page);
  let status: JobStatus = 'DRAFT';
  let deleted = false;

  const detail = () => {
    const published = status === 'DRAFT' ? null : version('PUBLISHED');
    const draft = status === 'DRAFT' ? version('DRAFT') : null;
    return {
      id: jobId,
      slug: 'backend-engineer',
      status,
      currentPublishedVersionId: published?.id ?? null,
      firstPublishedAt: published ? '2026-09-14T00:00:00.000Z' : null,
      closedAt: status === 'CLOSED' ? '2026-09-14T01:00:00.000Z' : null,
      currentDraftVersion: draft,
      currentPublishedVersion: published,
      versions: [published ?? draft],
    };
  };

  await page.route('**/api/skills', (route) =>
    route.fulfill({ contentType: 'application/json', body: '[]' }),
  );
  await page.route(`**/api/companies/${companyId}`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        company: { id: companyId, name: 'Acme', slug: 'acme', status: 'ACTIVE' },
        membership: { id: 'membership-qa', role: 'RECRUITER', status: 'ACTIVE', joinedAt: null },
        accessScope: 'COMPANY_MEMBER',
        permissions: { canManageCompany: true, canManageJobs: true },
      }),
    }),
  );
  await page.route(
    `**/api/companies/${companyId}/jobs/${jobId}/versions/${versionId}/intelligence-runs/latest`,
    (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ run: null }) }),
  );
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}/publish`, async (route) => {
    expect(route.request().method()).toBe('POST');
    status = 'PUBLISHED';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: jobId, status }),
    });
  });
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}/pause`, async (route) => {
    expect(route.request().method()).toBe('POST');
    status = 'PAUSED';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: jobId, status }),
    });
  });
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}/close`, async (route) => {
    expect(route.request().method()).toBe('POST');
    status = 'CLOSED';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: jobId, status }),
    });
  });
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}/reopen`, async (route) => {
    expect(route.request().method()).toBe('POST');
    status = 'PUBLISHED';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: jobId, status }),
    });
  });
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}/archive`, async (route) => {
    expect(route.request().method()).toBe('POST');
    status = 'ARCHIVED';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: jobId, status }),
    });
  });
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}`, async (route) => {
    if (route.request().method() === 'DELETE') {
      deleted = true;
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ id: jobId, status: 'ARCHIVED' }),
      });
      return;
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(detail()) });
  });
  await page.route(`**/api/companies/${companyId}/jobs`, (route) =>
    route.fulfill({ contentType: 'application/json', body: '[]' }),
  );

  await page.goto(`/recruiter/companies/${companyId}/jobs/${jobId}`);
  await expect(page.getByRole('heading', { name: 'Backend Engineer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Archive' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Pause' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Publish draft' }).click();
  await expect(
    page.getByText('This opening is live. Pause or close it when candidate intake should stop.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Pause' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Close' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Pause' }).click();

  await expect(
    page.getByText(
      'Candidate discovery is paused. Reopen the current published version or close the opening.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Reopen' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Reopen' }).click();
  await expect(
    page.getByText('This opening is live. Pause or close it when candidate intake should stop.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await page.getByRole('menuitem', { name: 'Pause' }).click();
  await expect(
    page.getByText(
      'Candidate discovery is paused. Reopen the current published version or close the opening.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await page.getByRole('menuitem', { name: 'Close' }).click();
  await expect(page.getByRole('heading', { name: 'Close this job?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm close' }).click();

  await expect(
    page.getByText(
      'Candidate intake is closed. Reopen, archive, or delete the job when appropriate.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Reopen' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Archive' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page.getByRole('heading', { name: 'Archive this job?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm archive' }).click();

  await expect(page.getByText('This job is archived and read-only.')).toBeVisible();
  await expect(page.getByText('Archived job snapshot')).toBeVisible();
  await page.getByRole('button', { name: 'Job actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Reopen' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('heading', { name: 'Delete this job?' })).toBeVisible();
  await page.getByRole('button', { name: 'Confirm delete' }).click();

  await expect(page).toHaveURL(new RegExp(`/recruiter/companies/${companyId}/jobs$`));
  await expect(page.getByRole('heading', { name: 'Jobs' })).toBeVisible();
  await expect(page.getByText('No jobs yet')).toBeVisible();
  expect(deleted).toBe(true);
  expect(issues).toEqual([]);
});

test('reviewer sees job detail without management lifecycle actions', async ({ page }) => {
  await seedRecruiterSession(page);
  await page.route('**/api/skills', (route) =>
    route.fulfill({ contentType: 'application/json', body: '[]' }),
  );
  await page.route(`**/api/companies/${companyId}`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        company: { id: companyId, name: 'Acme', slug: 'acme', status: 'ACTIVE' },
        membership: { id: 'membership-qa', role: 'REVIEWER', status: 'ACTIVE', joinedAt: null },
        accessScope: 'COMPANY_MEMBER',
        permissions: { canManageCompany: false, canManageJobs: false },
      }),
    }),
  );
  await page.route(
    `**/api/companies/${companyId}/jobs/${jobId}/versions/${versionId}/intelligence-runs/latest`,
    (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ run: null }) }),
  );
  await page.route(`**/api/companies/${companyId}/jobs/${jobId}`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: jobId,
        slug: 'backend-engineer',
        status: 'PUBLISHED',
        currentPublishedVersionId: versionId,
        firstPublishedAt: '2026-09-14T00:00:00.000Z',
        closedAt: null,
        currentDraftVersion: null,
        currentPublishedVersion: version('PUBLISHED'),
        versions: [version('PUBLISHED')],
      }),
    }),
  );

  await page.goto(`/recruiter/companies/${companyId}/jobs/${jobId}`);
  await expect(page.getByText('Read-only job snapshot')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Job actions' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View applicants' })).toBeVisible();
});
