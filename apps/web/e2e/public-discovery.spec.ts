import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import type { AppWorkspace } from '@hiresense/types';

interface PublicJob {
  id: string;
  company: { id: string; name: string };
  version: { title: string };
}

interface PublicCompany {
  id: string;
  name: string;
  headquartersAddress: string | null;
}

interface PublicJobsResponse {
  items: PublicJob[];
}

interface PublicCompaniesResponse {
  items: PublicCompany[];
}

interface JobFacets {
  locations: Array<{ id: string; name: string; count: number }>;
}
const CANDIDATE_EMAIL = 'candidate@hiresense.life';
const PASSWORD = 'Password123!';
const VIEWPORT_WIDTHS = [360, 390, 430, 768, 1024, 1280, 1440, 1600, 1920] as const;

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
async function seedAuthSession(
  page: Page,
  roles: string[],
  workspaces: AppWorkspace[],
  email = CANDIDATE_EMAIL,
) {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: 'user-qa',
          email,
          avatarUrl: null,
          roles,
          workspaces,
        },
        sessionId: 'Session00001',
      }),
    });
  });
}

function captureRuntimeIssues(page: Page) {
  const issues: string[] = [];
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    const text = message.text();
    if (
      message.type() === 'error' &&
      !text.includes('Failed to load resource: the server responded with a status of 404') &&
      !text.includes('Failed to load resource: the server responded with a status of 401') &&
      !text.includes('Failed to load resource: the server responded with a status of 429')
    )
      issues.push(`console error: ${text}`);
    if (message.type() === 'warning' && /Base UI:|native\s+<button>|expected a native/i.test(text))
      issues.push(`console warning: ${text}`);
  });
  return issues;
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    viewport: window.innerWidth,
    root: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(overflow.root - overflow.viewport).toBeLessThanOrEqual(1);
  expect(overflow.body - overflow.viewport).toBeLessThanOrEqual(1);
}

async function expectTouchTarget(page: Page, locator: ReturnType<Page['getByRole']>) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(32);
  expect(box!.height).toBeGreaterThanOrEqual(32);
}

async function expectFocusInside(page: Page, selector: string) {
  await expect
    .poll(() =>
      page.evaluate((value) => {
        const root = document.querySelector(value);
        return !!root && !!document.activeElement && root.contains(document.activeElement);
      }, selector),
    )
    .toBe(true);
}

async function loginCandidate(page: Page) {
  await page.getByLabel('Email').fill(CANDIDATE_EMAIL);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function publicFixture(request: APIRequestContext) {
  const [jobsResponse, companiesResponse, facetsResponse] = await Promise.all([
    request.get('http://localhost:4000/api/jobs?limit=1'),
    request.get('http://localhost:4000/api/public/companies?limit=1'),
    request.get('http://localhost:4000/api/discovery/job-facets'),
  ]);
  expect(jobsResponse.ok()).toBeTruthy();
  expect(companiesResponse.ok()).toBeTruthy();
  expect(facetsResponse.ok()).toBeTruthy();
  const jobs = (await jobsResponse.json()) as PublicJobsResponse;
  const companies = (await companiesResponse.json()) as PublicCompaniesResponse;
  const facets = (await facetsResponse.json()) as JobFacets;
  expect(jobs.items.length).toBeGreaterThan(0);
  expect(companies.items.length).toBeGreaterThan(0);
  expect(facets.locations.length).toBeGreaterThan(0);
  return { job: jobs.items[0]!, company: companies.items[0]!, location: facets.locations[0]! };
}

test('public discovery works anonymously on desktop without Base UI warnings', async ({
  page,
  request,
}) => {
  const fixture = await publicFixture(request);
  const issues = captureRuntimeIssues(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Find a job first/i })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Jobs' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Companies' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open HireSense' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Open HireSense' }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=%2F$/);
  await expect(page.getByRole('tab', { name: 'Sign in' })).toBeVisible();
  await page
    .getByLabel('Email')
    .evaluate((element) => element.dispatchEvent(new Event('keydown', { bubbles: true })));
  await page.getByRole('tab', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=%2F&mode=register$/);
  await expect(page.getByLabel('Account type')).toHaveCount(0);
  await expect(page.getByLabel('Confirm password')).toHaveCount(0);

  await page.goto(`/jobs?locationId=${encodeURIComponent(fixture.location.id)}`);
  await expect(page.getByRole('heading', { name: 'Find your next opportunity' })).toBeVisible();
  await expect(page.getByText(/published jobs/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Location' })).toContainText(fixture.location.name);
  await expectNoHorizontalOverflow(page);

  await page.goto(
    '/jobs?experienceMinMonths=13&experienceMaxMonths=24&salaryCurrency=VND&salaryMin=20000000&sort=oldest',
  );
  await expect(page.getByRole('button', { name: /1–2 years required/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /20M\+ VND/ })).toBeVisible();
  await expect(page.getByLabel('Sort jobs')).toContainText('Oldest first');
  await expectNoHorizontalOverflow(page);

  await page.goto(`/jobs/${fixture.job.id}`);
  await expect(page.getByRole('heading', { name: fixture.job.version.title })).toBeVisible();
  await expect(page.getByText(fixture.job.company.name).first()).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `https://hiresense.life/jobs/${fixture.job.id}`,
  );
  const jobJsonLd = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}',
  ) as { '@type'?: string; title?: string; hiringOrganization?: { name?: string } };
  expect(jobJsonLd['@type']).toBe('JobPosting');
  expect(jobJsonLd.title).toBe(fixture.job.version.title);
  expect(jobJsonLd.hiringOrganization?.name).toBe(fixture.job.company.name);
  await expect(page.getByRole('button', { name: 'Sign in to apply' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: 'Sign in to apply' }).click();
  await expect(page).toHaveURL(
    new RegExp(
      `/login\\?returnTo=${encodeURIComponent(`/jobs/${fixture.job.id}`).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
    ),
  );

  await page.goto('/companies');
  await expect(page.getByRole('heading', { name: 'Companies hiring now' })).toBeVisible();
  await expect(page.getByText(/companies with active jobs/)).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto(`/companies?locationId=${encodeURIComponent(fixture.location.id)}`);
  await expect(page.getByRole('button', { name: 'Company location' })).toContainText(
    fixture.location.name,
  );
  await expectNoHorizontalOverflow(page);

  await page.goto(`/companies/${fixture.company.id}`);
  await expect(
    page.getByRole('heading', { name: fixture.company.name, exact: true }),
  ).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    `https://hiresense.life/companies/${fixture.company.id}`,
  );
  const companyJsonLd = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ?? '{}',
  ) as { '@type'?: string; name?: string };
  expect(companyJsonLd['@type']).toBe('Organization');
  expect(companyJsonLd.name).toBe(fixture.company.name);
  await expect(page.getByText(/active jobs/).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const jobHtml = await request.get(`http://localhost:3000/jobs/${fixture.job.id}`);
  const companyHtml = await request.get(`http://localhost:3000/companies/${fixture.company.id}`);
  expect(jobHtml.ok()).toBeTruthy();
  expect(companyHtml.ok()).toBeTruthy();
  expect(await jobHtml.text()).toContain('application/ld+json');
  expect(await companyHtml.text()).toContain('application/ld+json');
  expect(issues).toEqual([]);
});

test('public discovery remains usable on mobile without horizontal overflow', async ({
  page,
  request,
}) => {
  const fixture = await publicFixture(request);
  const issues = captureRuntimeIssues(page);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Find a job first/i })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  const navTrigger = page.getByRole('button', { name: 'Open navigation' });
  await expectTouchTarget(page, navTrigger);
  await navTrigger.click();
  await expect(page.getByRole('heading', { name: 'HireSense' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Jobs' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Companies' })).toBeVisible();
  await expectFocusInside(page, '[data-slot="sheet-content"]');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'HireSense' })).toBeHidden();
  await expect(navTrigger).toBeFocused();

  await page.goto('/jobs');
  const filterTrigger = page.getByRole('button', { name: /Filters/ });
  await expectTouchTarget(page, filterTrigger);
  await filterTrigger.click();
  await expect(page.getByRole('heading', { name: 'Filter jobs' })).toBeVisible();
  await expect(
    page.locator('[data-slot="sheet-content"]').getByRole('combobox').first(),
  ).toBeVisible();
  await expectFocusInside(page, '[data-slot="sheet-content"]');
  await expectNoHorizontalOverflow(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Filter jobs' })).toBeHidden();
  await expect(filterTrigger).toBeFocused();

  await page.goto(`/jobs/${fixture.job.id}`);
  await expect(page.getByRole('heading', { name: fixture.job.version.title })).toBeVisible();
  const apply = page.getByRole('button', { name: 'Sign in to apply' });
  await expect(apply).toBeVisible();
  await expectTouchTarget(page, apply);
  await expectNoHorizontalOverflow(page);

  await page.goto(`/companies/${fixture.company.id}`);
  await expect(
    page.getByRole('heading', { name: fixture.company.name, exact: true }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect(issues).toEqual([]);
});

test('public discovery stays overflow-safe across accepted responsive widths and dark mode', async ({
  page,
}) => {
  const issues = captureRuntimeIssues(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const width of VIEWPORT_WIDTHS) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    for (const path of ['/', '/jobs', '/companies']) {
      await page.goto(path);
      await expectNoHorizontalOverflow(page);
    }
  }
  await expect(page.locator('html')).toHaveClass(/dark/);
  expect(issues).toEqual([]);
});

test('public registration creates a candidate account pending email verification', async ({
  page,
}) => {
  const email = 'new-candidate@example.com';
  await page.route('**/api/auth/register', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ email });
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ email, verificationRequired: true, emailSent: true }),
    });
  });

  await page.goto('/login?returnTo=%2F&mode=register');
  await page.getByLabel('Email').fill(email);
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText(`Verify ${email} before signing in.`)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('hiresense.auth'))).toBeNull();

  let verificationRequests = 0;
  await page.route('**/api/auth/verify-email', async (route) => {
    verificationRequests += 1;
    expect(route.request().postDataJSON()).toEqual({
      token: 'verification-token-value-long-enough',
      password: PASSWORD,
    });
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ verified: true }),
    });
  });
  await page.goto('/verify-email?token=verification-token-value-long-enough');
  await expect(page.getByLabel('New password', { exact: true })).toBeVisible();
  expect(verificationRequests).toBe(0);
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Verify and set password' }).click();
  await expect(
    page.getByText('Your candidate account is active. You can sign in now.'),
  ).toBeVisible();
  expect(verificationRequests).toBe(1);
});

test('admin can approve a recruiter request with explicit confirmation', async ({ page }) => {
  const issues = captureRuntimeIssues(page);
  await seedAuthSession(page, ['ADMIN'], ['candidate', 'recruiter', 'admin'], 'admin@example.com');
  let approved = false;
  const company = {
    name: 'Acme Hiring',
    description: 'Verified company profile for recruiter access.',
    websiteUrl: 'https://example.com',
    headquartersAddress: 'Hanoi, Vietnam',
    companySizeMin: 10,
    companySizeMax: 50,
    industries: ['Software', 'AI'],
  };
  await page.route('**/api/admin/recruiter-requests**', async (route) => {
    const request = route.request();
    if (request.method() === 'PATCH') {
      expect(request.url()).toContain('/api/admin/recruiter-requests/request-qa');
      expect(request.postDataJSON()).toEqual({
        decision: 'APPROVED',
        confirmation: 'APPROVE',
        reason: 'Company details verified',
        expectedRevision: 1,
      });
      approved = true;
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'request-qa',
          status: 'APPROVED',
          reviewedAt: new Date().toISOString(),
          reason: 'Company details verified',
          company: { id: 'company-qa', name: company.name, slug: 'acme-hiring-request-qa' },
        }),
      });
      return;
    }
    const url = new URL(request.url());
    expect(url.searchParams.get('status')).toBe('PENDING');
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        items: approved
          ? []
          : [
              {
                id: 'request-qa',
                revision: 1,
                status: 'PENDING',
                company,
                requester: {
                  id: 'candidate-qa',
                  email: 'candidate@example.com',
                  status: 'ACTIVE',
                  emailVerifiedAt: '2026-09-14T00:00:00.000Z',
                },
                approvedCompany: null,
                reviewedBy: null,
                reviewedAt: null,
                decisionReason: null,
                createdAt: '2026-09-14T00:00:00.000Z',
                updatedAt: '2026-09-14T00:00:00.000Z',
              },
            ],
        pagination: { page: 1, limit: 20, total: approved ? 0 : 1, totalPages: approved ? 0 : 1 },
      }),
    });
  });

  await page.goto('/admin/recruiter-requests');
  await expect(page.getByRole('heading', { name: 'Recruiter requests' })).toBeVisible();
  await expect(page.getByText(company.name)).toBeVisible();
  await expect(page.getByText(company.websiteUrl)).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Approve recruiter access for candidate@example.com?' }),
  ).toBeVisible();
  await page.getByLabel('Approve reason').fill('Company details verified');
  await page.getByRole('button', { name: 'Confirm approve' }).click();
  await expect(page.getByText('No recruiter requests found')).toBeVisible();
  expect(approved).toBe(true);
  expect(issues).toEqual([]);
});

test('candidate sees recruiter rejection and refreshes role after later approval', async ({
  page,
}) => {
  let approved = false;
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: 'user-qa',
          email: CANDIDATE_EMAIL,
          avatarUrl: null,
          roles: approved ? ['CANDIDATE', 'RECRUITER'] : ['CANDIDATE'],
          workspaces: approved ? ['candidate', 'recruiter'] : ['candidate'],
        },
        sessionId: 'Session00001',
      }),
    });
  });
  await page.route('**/api/account/me', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'user-qa',
        email: CANDIDATE_EMAIL,
        emailVerified: true,
        avatarUrl: null,
        roles: approved ? ['CANDIDATE', 'RECRUITER'] : ['CANDIDATE'],
        workspaces: approved ? ['candidate', 'recruiter'] : ['candidate'],
        recruiterRequest: approved
          ? {
              id: 'request-approved',
              status: 'APPROVED',
              company: {
                name: 'Acme Hiring',
                description: 'Verified company profile.',
                websiteUrl: 'https://example.com',
                headquartersAddress: 'Hanoi, Vietnam',
                companySizeMin: 10,
                companySizeMax: 50,
                industries: ['Software'],
              },
              approvedCompany: { id: 'company-qa', name: 'Acme Hiring', slug: 'acme-hiring' },
              reviewedAt: '2026-09-14T01:00:00.000Z',
              decisionReason: 'Company details verified',
              createdAt: '2026-09-14T00:00:00.000Z',
            }
          : {
              id: 'request-rejected',
              status: 'REJECTED',
              company: {
                name: 'Acme Draft',
                description: 'Draft company profile.',
                websiteUrl: 'https://example.com',
                headquartersAddress: 'Hanoi, Vietnam',
                companySizeMin: 10,
                companySizeMax: 50,
                industries: ['Software'],
              },
              approvedCompany: null,
              reviewedAt: '2026-09-14T00:30:00.000Z',
              decisionReason: 'Please provide verifiable company details.',
              createdAt: '2026-09-14T00:00:00.000Z',
            },
      }),
    });
  });
  await page.route('**/api/companies/me', (route) =>
    route.fulfill({ contentType: 'application/json', body: '[]' }),
  );

  await page.goto('/candidate/settings');
  await expect(page.getByText('Recruiter access request was rejected')).toBeVisible();
  await expect(page.getByText('Please provide verifiable company details.')).toBeVisible();
  await page.getByRole('button', { name: 'Request recruiter access again' }).click();
  await expect(page.getByLabel('Company name')).toBeVisible();

  approved = true;
  await page.reload();
  await expect(page.getByText('Recruiter access is active.')).toBeVisible();
  await page.goto('/recruiter');
  await expect(page.getByText('Recruiter workspace')).toBeVisible();
});

test('candidate login returns to the canonical public job with private apply controls', async ({
  page,
  request,
}) => {
  const fixture = await publicFixture(request);
  const issues = captureRuntimeIssues(page);
  await page.goto(`/jobs/${fixture.job.id}`);
  await page.getByRole('button', { name: 'Sign in to apply' }).click();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  await loginCandidate(page);
  await expect(page).toHaveURL(new RegExp(`/jobs/${fixture.job.id}$`));
  await expect(page.getByRole('button', { name: 'Open account menu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open HireSense' })).toHaveCount(0);
  const savedStatus = page.waitForResponse(
    (response) =>
      response.request().method() === 'GET' &&
      response.url().includes(`/api/candidates/me/saved-jobs/${fixture.job.id}`),
  );
  await page.reload();
  await savedStatus;
  const alreadySaved = page.getByRole('button', { name: 'Saved', exact: true });
  if (await alreadySaved.isVisible()) {
    await alreadySaved.click();
    await expect(page.getByRole('button', { name: 'Save job' })).toBeVisible();
  }
  const save = page.getByRole('button', { name: 'Save job' });
  await expect(save).toBeVisible();
  await save.click();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Saved', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save job' })).toBeVisible();
  await expect(page.getByLabel('Resume version')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit application' })).toBeVisible();

  await page.goto('/candidate/profile');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
  await expect(page.getByLabel('Avatar')).toBeVisible();

  await page.goto('/candidate/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.locator('main').getByText(CANDIDATE_EMAIL, { exact: true })).toBeVisible();
  await expect(page.getByLabel('Avatar')).toHaveCount(0);
  await expect(page.getByText('Recruiter access', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Company name')).toHaveCount(0);
  await page.getByRole('button', { name: 'Request recruiter access' }).click();
  await expect(page.getByLabel('Company name')).toBeVisible();
  await expect(page.getByLabel('Description')).toHaveAttribute('required', '');
  await expect(page.getByLabel('Website')).toHaveAttribute('required', '');
  await expect(page.getByLabel('Headquarters address')).toHaveAttribute('required', '');
  await expect(page.getByLabel('Company size minimum')).toHaveAttribute('required', '');
  await expect(page.getByLabel('Company size maximum')).toHaveAttribute('required', '');
  await expect(page.getByText('At least one industry is required.')).toBeVisible();

  const recruiterCompany = {
    name: 'HireSense QA Company',
    description: 'Company profile submitted with recruiter access request.',
    websiteUrl: 'https://example.com',
    headquartersAddress: 'Ho Chi Minh City, Vietnam',
    companySizeMin: 10,
    companySizeMax: 50,
    industries: ['Software'],
  };
  await page.route('**/api/account/recruiter-request', async (route) => {
    expect(route.request().postDataJSON()).toEqual(recruiterCompany);
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'request-qa',
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        company: recruiterCompany,
      }),
    });
  });
  await page.getByLabel('Company name').fill(recruiterCompany.name);
  await page.getByLabel('Description').fill(recruiterCompany.description);
  await page.getByLabel('Website').fill(recruiterCompany.websiteUrl);
  await page.getByLabel('Headquarters address').fill(recruiterCompany.headquartersAddress);
  await page.getByLabel('Company size minimum').fill(String(recruiterCompany.companySizeMin));
  await page.getByLabel('Company size maximum').fill(String(recruiterCompany.companySizeMax));
  await page.getByLabel('Industries').fill(recruiterCompany.industries[0]!);
  await page.getByRole('button', { name: 'Add' }).click();
  await page.getByRole('button', { name: 'Submit recruiter request' }).click();
  await expect(page.getByText('Recruiter access request is pending.')).toBeVisible();
  await expect(page.getByText(recruiterCompany.name)).toBeVisible();

  let logoutCalled = false;
  await page.route('**/api/auth/logout', async (route) => {
    logoutCalled = true;
    expect(route.request().method()).toBe('POST');
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    await route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Open account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(logoutCalled).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('hiresense.auth'))).toBeNull();
  expect(issues).toEqual([]);
});

test('concurrent expired requests share one refresh and keep the session signed in', async ({
  page,
}) => {
  await seedAuthSession(page, ['CANDIDATE'], ['candidate']);
  let refreshCount = 0;
  const profile = {
    id: 'candidate-qa',
    userId: 'user-qa',
    fullName: 'Session QA',
    phone: null,
    headline: null,
    summary: null,
    city: null,
    region: null,
    countryCode: null,
    timezone: 'Asia/Bangkok',
    experienceMonthsDeclared: null,
    portfolioUrl: null,
    githubUrl: null,
    linkedinUrl: null,
  };
  let refreshed = false;
  const authenticated = async (route: Route, body: unknown) => {
    if (!refreshed) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  };
  await page.route('**/api/auth/refresh', async (route) => {
    refreshCount += 1;
    if (refreshCount > 1) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      return;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 50);
    await promise;
    refreshed = true;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        user: {
          id: 'user-qa',
          email: CANDIDATE_EMAIL,
          avatarUrl: null,
          roles: ['CANDIDATE'],
          workspaces: ['candidate'],
        },
        sessionId: 'Session00001',
      }),
    });
  });
  await page.route('**/api/candidates/me', (route) => authenticated(route, profile));
  await page.route('**/api/candidates/me/applications', (route) => authenticated(route, []));
  await page.route('**/api/resumes', (route) => authenticated(route, []));
  await page.route('**/api/candidates/me/saved-jobs', (route) => authenticated(route, []));

  await page.goto('/candidate');
  await expect(page.getByRole('heading', { name: 'Welcome, Session QA' })).toBeVisible();
  expect(refreshCount).toBe(1);
});

test('saved jobs renders API errors with the shadcn empty state', async ({ page }) => {
  await seedAuthSession(page, ['CANDIDATE'], ['candidate']);
  const sentinel = 'qa-profile-not-found-sentinel';
  await page.route('**/api/candidates/me/saved-jobs', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Candidate profile not found', code: sentinel }),
    }),
  );

  await page.goto('/candidate/saved-jobs');
  const empty = page.locator('[data-slot="empty"]');
  await expect(empty).toBeVisible();
  await expect(empty.getByText('Unable to load saved jobs')).toBeVisible();
  await expect(empty).not.toContainText(sentinel);
  await expect(page.locator('[data-slot="alert"]')).toHaveCount(0);
  await expect(
    empty.getByRole('link', { name: /Browse jobs|Khám phá việc làm|Jobs/i }),
  ).toBeVisible();
});

test('candidate can withdraw an active application with confirmation', async ({ page }) => {
  await page.goto('/login');
  await loginCandidate(page);
  await expect(page).toHaveURL(/\/candidate$/);

  const applicationId = 'application-withdraw-qa';
  let withdrawn = false;
  let activityReads = 0;
  await page.route(`**/api/candidates/me/applications/${applicationId}`, async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: applicationId,
        jobId: 'job-qa',
        jobVersionId: 'job-version-qa',
        resumeVersionId: 'resume-version-qa',
        coverLetter: null,
        appliedAt: '2026-09-01T00:00:00.000Z',
        withdrawnAt: withdrawn ? '2026-09-14T00:00:00.000Z' : null,
        currentStage: {
          id: withdrawn ? 'stage-withdrawn' : 'stage-applied',
          code: withdrawn ? 'WITHDRAWN' : 'APPLIED',
          name: withdrawn ? 'Withdrawn' : 'Applied',
          ordinal: withdrawn ? 99 : 1,
          isTerminal: withdrawn,
          terminalOutcome: withdrawn ? 'WITHDRAWN' : null,
        },
        job: {
          id: 'job-qa',
          slug: 'qa-job',
          status: 'PUBLISHED',
          company: {
            id: 'company-qa',
            name: 'HireSense QA Company',
            slug: 'hiresense-qa-company',
            description: null,
            websiteUrl: null,
          },
        },
        jobVersion: {
          id: 'job-version-qa',
          versionNo: 1,
          title: 'QA Engineer',
          summary: null,
          employmentType: 'FULL_TIME',
          workplaceType: 'REMOTE',
        },
        resumeVersion: {
          id: 'resume-version-qa',
          versionNo: 1,
          resume: { id: 'resume-qa', name: 'Primary CV' },
        },
      }),
    });
  });
  await page.route(`**/api/candidates/me/applications/${applicationId}/matching/current`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: null,
        jobVersionId: 'job-version-1',
        resumeVersionId: 'resume-version-1',
        completedAt: null,
        status: 'WAITING_FOR_CV',
        strengths: [],
        relatedStrengths: [],
        clarifications: [],
        coverage: 'COMPLETE',
        notices: ['REFERENCE_ONLY'],
        canRetry: false,
      }),
    }),
  );
  await page.route(`**/api/candidates/me/applications/${applicationId}/interviews`, (route) =>
    route.fulfill({ contentType: 'application/json', body: '[]' }),
  );
  await page.route(`**/api/candidates/me/applications/${applicationId}/activity`, async (route) => {
    activityReads += 1;
    await route.fulfill({ contentType: 'application/json', body: '[]' });
  });
  await page.route(`**/api/candidates/me/applications/${applicationId}/withdraw`, async (route) => {
    expect(route.request().method()).toBe('POST');
    withdrawn = true;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: applicationId }),
    });
  });

  await page.goto(`/candidate/applications/${applicationId}`);
  await expect(page.getByRole('heading', { name: 'QA Engineer' })).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await expect(page.getByRole('heading', { name: 'Withdraw this application?' })).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw application' }).click();
  await expect(page.getByText('Withdrawn', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
  expect(withdrawn).toBe(true);
  expect(activityReads).toBeGreaterThanOrEqual(2);
});

test('candidate can manage resume lifecycle actions', async ({ page }) => {
  await seedAuthSession(page, ['CANDIDATE'], ['candidate']);

  const resumeId = 'resume-lifecycle-qa';
  let isDefault = false;
  let deleted = false;
  let currentVersion = 1;
  let downloadCalled = false;
  let previewCalled = false;
  const listItem = () => ({
    id: resumeId,
    name: 'Primary CV',
    isDefault,
    currentVersionId: `resume-version-${currentVersion}`,
    currentVersion: {
      id: `resume-version-${currentVersion}`,
      versionNo: currentVersion,
      createdAt: '2026-09-01T00:00:00.000Z',
      file: { originalFilename: `resume-v${currentVersion}.pdf`, sizeBytes: '1024' },
    },
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  });
  const detail = () => ({
    id: resumeId,
    name: 'Primary CV',
    isDefault,
    currentVersionId: `resume-version-${currentVersion}`,
    versions: Array.from({ length: currentVersion }, (_, index) => {
      const versionNo = index + 1;
      return {
        id: `resume-version-${versionNo}`,
        versionNo,
        fileObjectId: `file-${versionNo}`,
        createdAt: `2026-09-0${versionNo}T00:00:00.000Z`,
        file: {
          id: `file-${versionNo}`,
          originalFilename: `resume-v${versionNo}.pdf`,
          mimeType: 'application/pdf',
          sizeBytes: '1024',
          sha256: 'a'.repeat(64),
          status: 'ACTIVE',
        },
      };
    }),
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  });

  await page.route('**/api/resumes', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(deleted ? [] : [listItem()]),
    });
  });
  await page.route(`**/api/resumes/${resumeId}`, async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(detail()) });
      return;
    }
    if (route.request().method() === 'DELETE') {
      deleted = true;
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ id: resumeId, deleted: true }),
      });
      return;
    }
    await route.fallback();
  });
  await page.route(`**/api/resumes/${resumeId}/default`, async (route) => {
    expect(route.request().method()).toBe('PATCH');
    isDefault = true;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(listItem()) });
  });
  await page.route(`**/api/resumes/${resumeId}/versions`, async (route) => {
    expect(route.request().method()).toBe('POST');
    currentVersion = 2;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id: resumeId, version: { id: 'resume-version-2', versionNo: 2 } }),
    });
  });
  await page.route(
    `**/api/resumes/${resumeId}/versions/resume-version-2/parse-runs`,
    async (route) => {
      expect(route.request().method()).toBe('POST');
      await route.fulfill({ contentType: 'application/json', body: '{}' });
    },
  );
  await page.route(
    `**/api/resumes/${resumeId}/versions/resume-version-2/preview`,
    async (route) => {
      previewCalled = true;
      await route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' });
    },
  );
  await page.route(`**/api/resumes/${resumeId}/download`, async (route) => {
    downloadCalled = true;
    await route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' });
  });
  await page.route('**/api/resumes/**/parse-runs/latest', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }),
  );

  await page.goto('/candidate/resumes');
  await expect(page.getByText('Primary CV', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Manage' }).click();
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog.getByRole('heading', { name: 'Primary CV' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Set default' }).click();
  await expect(dialog.getByText('Default resume')).toBeVisible();

  await dialog.getByLabel('PDF file').setInputFiles({
    name: 'resume-v2.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n%%EOF'),
  });
  await dialog.getByRole('button', { name: 'Upload version' }).click();
  await expect(dialog.getByText(/v2 · resume-v2\.pdf/)).toBeVisible();

  let browserDownloads = 0;
  page.on('download', () => {
    browserDownloads += 1;
  });
  await dialog.getByRole('button', { name: 'Preview version 2' }).click();
  await expect(dialog.getByText('Preview v2')).toBeVisible();
  await expect(dialog.locator('[data-slot="pdf-viewer"]')).toBeVisible();
  expect(previewCalled).toBe(true);
  expect(browserDownloads).toBe(0);
  await dialog.getByRole('button', { name: 'Close PDF preview' }).click();

  await dialog.getByRole('button', { name: 'Download current' }).click();
  await expect.poll(() => downloadCalled).toBe(true);

  await dialog.getByRole('button', { name: 'Delete resume' }).click();
  await expect(page.getByRole('heading', { name: 'Delete Primary CV?' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete resume' }).last().click();
  await expect(page.getByText('No resumes yet')).toBeVisible();
  expect(deleted).toBe(true);
});
