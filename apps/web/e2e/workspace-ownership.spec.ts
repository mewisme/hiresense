import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { expect, test as base } from '@playwright/test';
import type { APIRequestContext, Browser, BrowserContext, Page, Request } from '@playwright/test';
import type { AppWorkspace } from '@hiresense/types';
import type {
  QaUserFixture,
  WorkspaceOwnershipFixture,
} from '../../api/test/e2e/workspace-ownership.fixtures';
import type {
  AdminCompanyDetail,
  AdminCompanyItem,
  AdminPagination,
} from '../src/features/admin/types';
import type { CandidateProfile } from '../src/features/candidate/types';

const origin = 'http://localhost:3000';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const execute = promisify(execFile);
let fixture: WorkspaceOwnershipFixture;
let manifestPath: string;

type Identity = { id: string; email: string; roles: string[]; workspaces: AppWorkspace[] };
type Picker = {
  items: Array<{ id: string; email: string; fullName: string | null }>;
  pagination: AdminPagination;
};
type OwnerMutation = {
  newOwnerUserId: string;
  expectedOwnerUserIds: string[];
  confirmation: 'ASSIGN_OWNER' | 'TRANSFER_OWNER';
  previousOwnerAction?: 'KEEP_AS_RECRUITER' | 'REMOVE_COMPANY_ACCESS';
  reason: string;
};

// Collect uncaught errors and the Base UI warnings that indicate broken controlled
// state/focus contracts. Expected HTTP failures in the negative cases are not errors.
const test = base.extend<{ runtimeErrors: string[] }>({
  runtimeErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (/Base UI/i.test(message.text()) && ['warning', 'error'].includes(message.type())) {
          errors.push(message.text());
        }
      });
      await use(errors);
      expect(errors, 'Uncaught page errors / Base UI warnings').toEqual([]);
    },
    { auto: true },
  ],
});

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: 'serial', retries: 0, timeout: 120_000 });

async function runFixture(command: 'create' | 'cleanup') {
  // Keep environment loading in the current root allowlisted launcher. The
  // absolute manifest survives pnpm --filter changing the child working directory.
  await execute(
    process.execPath,
    [
      resolve(root, 'scripts/run-scoped-env.mjs'),
      'ops',
      '--',
      'pnpm',
      '--filter',
      '@hiresense/api',
      'exec',
      'ts-node',
      '--transpile-only',
      'prisma/qa-workspace-ownership.ts',
      command,
      manifestPath,
    ],
    { cwd: root, timeout: 120_000, windowsHide: true },
  );
}

async function locale(context: BrowserContext, value: 'en' | 'vi' = 'en') {
  await context.addCookies([{ name: 'NEXT_LOCALE', value, url: origin }]);
}

async function signIn(page: Page, user: QaUserFixture, target = '/login', expected = '/recruiter') {
  await page.context().clearCookies();
  await locale(page.context());
  await page.goto(target);
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(fixture.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${origin}${expected}`, { timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toBeVisible();
}

async function authenticatedContext(browser: Browser, user: QaUserFixture) {
  const context = await browser.newContext({ baseURL: origin });
  try {
    await locale(context);
    const response = await context.request.post('/api/auth/login', {
      headers: { Origin: origin },
      data: { email: user.email, password: fixture.password },
    });
    expect(response.status()).toBe(201);
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function json<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(path);
  expect(response.status(), path).toBe(200);
  return response.json() as Promise<T>;
}

async function identity(request: APIRequestContext) {
  const body = await json<{ user: Identity; sessionId: string }>(request, '/api/auth/me');
  expect(body.sessionId).toEqual(expect.any(String));
  expect(body.sessionId).not.toBe('');
  return body.user;
}

async function company(request: APIRequestContext, id: string) {
  return json<AdminCompanyDetail>(request, `/api/admin/companies/${id}`);
}

function owners(detail: AdminCompanyDetail) {
  return detail.memberships.filter(
    (member) => member.role === 'OWNER' && member.status === 'ACTIVE',
  );
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible()) {
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
  }
}

async function screenshot(page: Page, name: string) {
  await noOverflow(page);
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await test.info().attach(name, { path, contentType: 'image/png' });
}

async function searchRecruiters(page: Page, q: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Search recruiters', { exact: true }).fill(q);
  const response = page.waitForResponse((r) => {
    const url = new URL(r.url());
    return (
      url.pathname === '/api/admin/recruiters' &&
      url.searchParams.get('q') === q &&
      url.searchParams.get('page') === '1'
    );
  });
  // Enter searches; it must never submit the enclosing ownership form.
  await dialog.getByLabel('Search recruiters', { exact: true }).press('Enter');
  const result = await response;
  expect(result.status()).toBe(200);
  return result.json() as Promise<Picker>;
}

async function chooseRecruiter(page: Page, user: QaUserFixture) {
  const select = page
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Choose recruiter', exact: true });
  await expect(select).toBeEnabled();
  await select.focus();
  await page.keyboard.press('Enter');
  const option = page.getByRole('option', { name: user.email, exact: true });
  await expect(option).toBeVisible();
  await option.press('Enter');
  await expect(select).toContainText(user.email);
}

async function submitOwner(page: Page, label: string, status = 200) {
  const response = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname.endsWith('/owner'),
  );
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click();
  expect((await response).status()).toBe(status);
}

test.beforeAll(async () => {
  test.setTimeout(120_000);
  manifestPath = resolve(root, '.local/qa/workspace-ownership', `${randomUUID()}.json`);
  await runFixture('create');
  fixture = JSON.parse(await readFile(manifestPath, 'utf8')) as WorkspaceOwnershipFixture;
  expect(fixture.users.pickerRecruiters).toHaveLength(19);
  expect(fixture.companies.catalogue).toHaveLength(19);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  // A beforeAll assertion/read or any scenario can fail after commit. The runner
  // owns identity/prefix validation and FK-ordered cleanup, not this browser file.
  if (manifestPath && existsSync(manifestPath)) await runFixture('cleanup');
});

test.beforeEach(async ({ context }) => {
  await locale(context);
});

test('C1: ADMIN-only switches all workspaces and preserves nested URL/history', async ({
  page,
  context,
}) => {
  await signIn(page, fixture.users.admin, '/login?returnTo=https%3A%2F%2Fevil.example', '/admin');
  expect(await identity(context.request)).toEqual(
    expect.objectContaining({
      roles: ['ADMIN'],
      workspaces: ['candidate', 'recruiter', 'admin'],
    }),
  );
  const switcher = page.getByRole('button', { name: 'Switch workspace', exact: true });
  await switcher.focus();
  await page.keyboard.press('Enter');
  for (const name of ['Candidate workspace', 'Recruiter workspace', 'Admin workspace']) {
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  }
  await screenshot(page, 'workspace-switcher-desktop-en');
  await page.getByRole('menuitem', { name: 'Candidate workspace', exact: true }).press('Enter');
  await expect(page).toHaveURL(`${origin}/candidate`);
  await page.goto('/candidate/settings');
  await expect(switcher).toBeVisible();
  await page.reload();
  await expect(switcher).toBeVisible();
  await expect(page).toHaveURL(`${origin}/candidate/settings`);
  await page.goBack();
  await expect(page).toHaveURL(`${origin}/candidate`);
  await page.goForward();
  await expect(page).toHaveURL(`${origin}/candidate/settings`);
  await switcher.click();
  await page.getByRole('menuitem', { name: 'Recruiter workspace', exact: true }).click();
  await expect(page).toHaveURL(`${origin}/recruiter`);
  await page.goto(`/recruiter/companies/${fixture.companies.ownerless.id}`);
  await expect(page.getByRole('button', { name: 'Edit profile', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit profile', exact: true })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/recruiter/companies/${fixture.companies.ownerless.id}`);
});

test('C2: global catalogue page two and ownerless company/draft business editing', async ({
  page,
  context,
}) => {
  await signIn(page, fixture.users.admin, '/login', '/admin');
  const id = fixture.companies.ownerless.id;
  expect((await context.request.get('/api/recruiters/me')).status()).toBe(404);
  await page.goto('/recruiter/companies');
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await expect(next).toBeEnabled();
  const pageTwo = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/admin/companies' &&
      new URL(r.url()).searchParams.get('page') === '2',
  );
  await next.click();
  const response = await pageTwo;
  expect(response.status()).toBe(200);
  const payload = (await response.json()) as {
    items: AdminCompanyItem[];
    pagination: AdminPagination;
  };
  expect(payload.pagination.page).toBe(2);
  expect(payload.pagination.limit).toBe(20);
  const expectedLinks = payload.items
    .filter((item) => !item.deletedAt)
    .map((item) => `/recruiter/companies/${item.id}`);
  expect(expectedLinks.length).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page
        .locator('main a[href^="/recruiter/companies/"]')
        .evaluateAll((links) =>
          links
            .map((link) => link.getAttribute('href'))
            .filter((href) => /^\/recruiter\/companies\/[A-Za-z0-9_-]{12}$/.test(href ?? '')),
        ),
    )
    .toEqual(expectedLinks);
  await page.goto(`/recruiter/companies/${id}`);
  const access = {
    membership: null,
    accessScope: 'SYSTEM_ADMIN',
    permissions: { canManageCompany: true, canManageJobs: true },
  };
  expect(await json(context.request, `/api/companies/${id}`)).toEqual(
    expect.objectContaining(access),
  );
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  await page.getByLabel('Company name', { exact: true }).fill('Workspace QA Company');
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === `/api/companies/${id}`,
  );
  await page.getByRole('button', { name: 'Save profile', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Workspace QA Company', exact: true }),
  ).toBeVisible();
  await screenshot(page, 'ownerless-company-desktop-en');
  await page.getByRole('button', { name: 'Create job', exact: true }).first().click();
  await page.getByLabel('Title', { exact: true }).fill('Workspace QA Draft');
  await page.getByLabel('Description', { exact: true }).fill('Isolated authorization verification');
  const created = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && new URL(r.url()).pathname === `/api/companies/${id}/jobs`,
  );
  await page.getByRole('button', { name: 'Create draft job', exact: true }).click();
  const createdResponse = await created;
  expect(createdResponse.status()).toBe(201);
  const draft = (await createdResponse.json()) as { id: string };
  await expect(page).toHaveURL(`${origin}/recruiter/companies/${id}/jobs/${draft.id}`);
  await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill('Workspace QA Draft Updated');
  const updated = page.waitForResponse(
    (r) =>
      r.request().method() === 'PATCH' && new URL(r.url()).pathname.endsWith(`/jobs/${draft.id}`),
  );
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  expect((await updated).status()).toBe(200);
  await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Workspace QA Draft Updated');
  await expect(page.getByLabel('Description', { exact: true })).toHaveValue(
    'Isolated authorization verification',
  );
  expect(await json(context.request, `/api/companies/${id}`)).toEqual(
    expect.objectContaining(access),
  );
  expect((await context.request.get('/api/recruiters/me')).status()).toBe(404);
  await screenshot(page, 'admin-draft-desktop-en');
});

test('C3: assigned role capabilities, deep returns and matching public menus', async ({
  page,
  context,
}) => {
  await signIn(page, fixture.users.recruiter1);
  expect(await identity(context.request)).toEqual(
    expect.objectContaining({ roles: ['RECRUITER'], workspaces: ['candidate', 'recruiter'] }),
  );
  const switcher = page.getByRole('button', { name: 'Switch workspace', exact: true });
  await switcher.click();
  await expect(
    page.getByRole('menuitem', { name: 'Candidate workspace', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Admin workspace', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Open account menu', exact: true }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Recruiter workspace', exact: true }),
  ).toHaveAttribute('href', '/recruiter');
  await expect(
    page.getByRole('menuitem', { name: 'Candidate workspace', exact: true }),
  ).toHaveAttribute('href', '/candidate');
  await expect(page.getByRole('menuitem', { name: 'Admin workspace', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/admin/users');
  await expect(page).toHaveURL(`${origin}/recruiter`);
  await signIn(
    page,
    fixture.users.candidate,
    '/login?returnTo=%2Frecruiter%2Fcompanies',
    '/candidate',
  );
  expect(await identity(context.request)).toEqual(
    expect.objectContaining({ roles: ['CANDIDATE'], workspaces: ['candidate'] }),
  );
  await switcher.click();
  await expect(
    page.getByRole('menuitem', { name: 'Candidate workspace', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: /Recruiter workspace|Admin workspace/ }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  for (const path of ['/recruiter/companies', '/admin/users']) {
    await page.goto(path);
    await expect(page).toHaveURL(`${origin}/candidate`);
  }
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Open account menu', exact: true }).click();
  await expect(
    page.getByRole('menuitem', { name: 'Candidate workspace', exact: true }),
  ).toHaveAttribute('href', '/candidate');
  await expect(
    page.getByRole('menuitem', { name: /Recruiter workspace|Admin workspace/ }),
  ).toHaveCount(0);
  await page.context().clearCookies();
  await locale(context);
  const deepPath = `/recruiter/companies/${fixture.companies.owned.id}?from=deep-link`;
  await page.goto(deepPath);
  await expect(page).toHaveURL(
    (url) => url.pathname === '/login' && url.searchParams.get('returnTo') === deepPath,
  );
  await page.getByLabel('Email', { exact: true }).fill(fixture.users.recruiter1.email);
  await page.getByLabel('Password', { exact: true }).fill(fixture.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${origin}${deepPath}`);
  await signIn(page, fixture.users.recruiter1, '/login?returnTo=%2F%2Fevil.example', '/recruiter');
  await signIn(page, fixture.users.admin, '/login?returnTo=%2Flogin', '/admin');
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Open account menu', exact: true }).click();
  for (const workspace of ['candidate', 'recruiter', 'admin'] as const) {
    await expect(
      page.getByRole('menuitem', {
        name: `${workspace[0].toUpperCase()}${workspace.slice(1)} workspace`,
        exact: true,
      }),
    ).toHaveAttribute('href', `/${workspace}`);
  }
});

test('C4: inherited candidates create only their own real profiles; gates stop premature requests', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const profiles: CandidateProfile[] = [];
  for (const [user, defaultPath, fullName] of [
    [fixture.users.admin, '/admin', 'Workspace QA Admin Candidate'],
    [fixture.users.recruiter1, '/recruiter', 'Workspace QA Recruiter Candidate'],
  ] as const) {
    await signIn(page, user, '/login', defaultPath);
    expect((await context.request.get('/api/candidates/me')).status()).toBe(404);
    const businessRequests: string[] = [];
    const writes: string[] = [];
    const observe = (request: Request) => {
      const path = new URL(request.url()).pathname;
      if (
        /^\/api\/(resumes(?:\/|$)|candidates\/me\/(applications|saved-jobs|job-recommendations))/.test(
          path,
        )
      )
        businessRequests.push(`${request.method()} ${path}`);
      if (request.method() === 'POST' && path === '/api/candidates/me') writes.push(path);
    };
    page.on('request', observe);
    try {
      for (const path of ['applications', 'resumes', 'saved-jobs', 'recommendations']) {
        await page.goto(`/candidate/${path}`);
        await expect(page.getByText('Candidate profile required', { exact: true })).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'Create profile', exact: true }),
        ).toHaveAttribute('href', '/candidate/profile');
      }
      expect(businessRequests).toEqual([]);
      expect(writes).toEqual([]);
      await screenshot(page, `candidate-prerequisite-${defaultPath.slice(1)}-desktop-en`);
      await page.getByRole('button', { name: 'Create profile', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Create profile', exact: true })).toBeEnabled();
      await page.getByLabel('Full name', { exact: true }).fill(fullName);
      const created = page.waitForResponse(
        (r) =>
          r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/candidates/me',
      );
      await page.getByRole('button', { name: 'Create profile', exact: true }).click();
      expect((await created).status()).toBe(201);
      await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled();
      expect(writes).toHaveLength(1);
      const profile = await json<CandidateProfile>(context.request, '/api/candidates/me');
      expect(profile).toEqual(expect.objectContaining({ userId: user.id, fullName }));
      profiles.push(profile);
      await page.reload();
      await expect(page.getByLabel('Full name', { exact: true })).toHaveValue(fullName);
      for (const path of [
        '/api/candidates/me/applications',
        '/api/candidates/me/saved-jobs',
        '/api/resumes',
      ]) {
        expect(await json(context.request, path)).toEqual([]);
      }
      await page.goto('/candidate/settings');
      await expect(page.getByText('Recruiter access is active.', { exact: true })).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Request recruiter access', exact: true }),
      ).toHaveCount(0);
      expect((await context.request.get('/api/recruiters/me')).status()).toBe(404);
    } finally {
      page.off('request', observe);
    }
  }
  expect(profiles[0].id).not.toBe(profiles[1].id);
  await signIn(page, fixture.users.admin, '/login', '/admin');
  expect(await json<CandidateProfile>(context.request, '/api/candidates/me')).toEqual(profiles[0]);
});

test('C4 negative: profile 500 cannot enable candidate or recruiter create mode', async ({
  page,
}) => {
  await signIn(page, fixture.users.recruiter2);
  for (const [path, profilePath] of [
    ['/candidate/profile', '/api/candidates/me'],
    ['/recruiter/profile', '/api/recruiters/me'],
  ]) {
    const writes: string[] = [];
    await page.route(`**${profilePath}`, async (route) => {
      if (route.request().method() !== 'GET') {
        writes.push(route.request().method());
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Profile service unavailable' }),
      });
    });
    try {
      await page.goto(path);
      await expect(
        page.getByRole('button', { name: 'Profile unavailable', exact: true }),
      ).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Create profile', exact: true })).toHaveCount(
        0,
      );
      await page.getByLabel('Full name', { exact: true }).fill('Must not create this profile');
      await page.getByLabel('Full name', { exact: true }).press('Enter');
      expect(writes).toEqual([]);
      await screenshot(page, `${path.split('/')[1]}-profile-unavailable-desktop-en`);
    } finally {
      await page.unroute(`**${profilePath}`);
    }
  }
  expect((await page.context().request.get('/api/candidates/me')).status()).toBe(404);
  expect((await page.context().request.get('/api/recruiters/me')).status()).toBe(404);
});

test('C5–6: real assignment, paginated picker, KEEP then REMOVE preserve global workspaces', async ({
  page,
  context,
  browser,
}) => {
  test.setTimeout(120_000);
  await signIn(page, fixture.users.admin, '/login', '/admin');
  const r1 = await authenticatedContext(browser, fixture.users.recruiter1);
  const r2 = await authenticatedContext(browser, fixture.users.recruiter2);
  try {
    const id = fixture.companies.ownerless.id;
    const mutations: OwnerMutation[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && new URL(request.url()).pathname.endsWith('/owner'))
        mutations.push(request.postDataJSON() as OwnerMutation);
    });
    await page.goto(`/admin/companies/${id}`);
    await page.getByRole('button', { name: 'Assign owner', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('radio')).toHaveCount(0);
    await searchRecruiters(page, fixture.users.recruiter1.email);
    await chooseRecruiter(page, fixture.users.recruiter1);
    await dialog.getByLabel('Reason', { exact: true }).fill('Assign isolated QA owner');
    await submitOwner(page, 'Confirm assignment');
    await expect(dialog).not.toBeVisible();
    expect(mutations[0]).toEqual({
      newOwnerUserId: fixture.users.recruiter1.id,
      expectedOwnerUserIds: [],
      confirmation: 'ASSIGN_OWNER',
      reason: 'Assign isolated QA owner',
    });
    await expect
      .poll(async () => owners(await company(context.request, id)).map((owner) => owner.user.id))
      .toEqual([fixture.users.recruiter1.id]);

    await page.getByRole('button', { name: 'Transfer owner', exact: true }).click();
    const picker = await searchRecruiters(page, fixture.runId);
    expect(picker.pagination).toEqual(
      expect.objectContaining({ page: 1, total: 21, totalPages: 2 }),
    );
    expect(picker.items.map((item) => item.id)).not.toContain(fixture.users.admin.id);
    expect(picker.items.map((item) => item.id)).not.toContain(fixture.users.candidate.id);
    const pageTwo = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/admin/recruiters' &&
        new URL(r.url()).searchParams.get('q') === fixture.runId &&
        new URL(r.url()).searchParams.get('page') === '2',
    );
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    const second = (await (await pageTwo).json()) as Picker;
    expect(second.items.map((user) => user.id)).toEqual([fixture.users.recruiter2.id]);
    await chooseRecruiter(page, fixture.users.recruiter2);
    const pageOne = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/admin/recruiters' &&
        new URL(r.url()).searchParams.get('q') === fixture.runId &&
        new URL(r.url()).searchParams.get('page') === '1',
    );
    await dialog.getByRole('button', { name: 'Previous', exact: true }).click();
    await pageOne;
    await expect(
      dialog.getByRole('combobox', { name: 'Choose recruiter', exact: true }),
    ).toContainText(fixture.users.recruiter2.email);
    for (const name of ['Keep as recruiter', 'Remove company access'])
      await expect(dialog.getByRole('radio', { name, exact: true })).not.toBeChecked();
    await dialog.getByLabel('Reason', { exact: true }).fill('Keep outgoing QA owner as recruiter');
    await expect(
      dialog.getByRole('button', { name: 'Confirm transfer', exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('radio', { name: 'Keep as recruiter', exact: true }).check();
    await screenshot(page, 'ownership-transfer-desktop-en');
    await submitOwner(page, 'Confirm transfer');
    await expect(dialog).not.toBeVisible();
    await expect
      .poll(async () => owners(await company(context.request, id)).map((owner) => owner.user.id))
      .toEqual([fixture.users.recruiter2.id]);
    let detail = await company(context.request, id);
    expect(
      detail.memberships.find((member) => member.user.id === fixture.users.recruiter1.id),
    ).toEqual(expect.objectContaining({ role: 'RECRUITER', status: 'ACTIVE' }));
    expect((await r1.request.get(`/api/companies/${id}`)).status()).toBe(200);
    expect((await r2.request.get(`/api/companies/${id}`)).status()).toBe(200);
    expect(mutations[1]).toEqual(
      expect.objectContaining({
        newOwnerUserId: fixture.users.recruiter2.id,
        expectedOwnerUserIds: [fixture.users.recruiter1.id],
        confirmation: 'TRANSFER_OWNER',
        previousOwnerAction: 'KEEP_AS_RECRUITER',
      }),
    );

    await page.getByRole('button', { name: 'Transfer owner', exact: true }).click();
    await searchRecruiters(page, fixture.users.recruiter1.email);
    await chooseRecruiter(page, fixture.users.recruiter1);
    await dialog.getByLabel('Reason', { exact: true }).fill('Remove outgoing QA company access');
    await dialog.getByRole('radio', { name: 'Remove company access', exact: true }).check();
    await submitOwner(page, 'Confirm transfer');
    await expect(dialog).not.toBeVisible();
    await expect
      .poll(async () => owners(await company(context.request, id)).map((owner) => owner.user.id))
      .toEqual([fixture.users.recruiter1.id]);
    detail = await company(context.request, id);
    expect(
      detail.memberships.find((member) => member.user.id === fixture.users.recruiter2.id),
    ).toEqual(expect.objectContaining({ role: 'RECRUITER', status: 'LEFT' }));
    expect(mutations[2]).toEqual(
      expect.objectContaining({
        expectedOwnerUserIds: [fixture.users.recruiter2.id],
        previousOwnerAction: 'REMOVE_COMPANY_ACCESS',
      }),
    );
    expect((await r2.request.get(`/api/companies/${id}`)).status()).toBe(403);
    expect((await r1.request.get(`/api/companies/${id}`)).status()).toBe(200);
    expect(await identity(r2.request)).toEqual(
      expect.objectContaining({ roles: ['RECRUITER'], workspaces: ['candidate', 'recruiter'] }),
    );
    expect(
      (await json<Array<{ company: { id: string } }>>(r2.request, '/api/companies/me')).map(
        (item) => item.company.id,
      ),
    ).toEqual([fixture.companies.other.id]);
    expect(await json(context.request, `/api/companies/${id}`)).toEqual(
      expect.objectContaining({ membership: null, accessScope: 'SYSTEM_ADMIN' }),
    );
    await page.goto(`/recruiter/companies/${id}`);
    await expect(page.getByRole('button', { name: 'Edit profile', exact: true })).toBeVisible();
    await signIn(page, fixture.users.recruiter2);
    await page.goto(`/recruiter/companies/${id}`);
    await expect(page.getByText('Unable to load company', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit profile', exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(`${origin}/recruiter/companies/${id}`);
    await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toBeVisible();
    await page.goto('/recruiter/companies');
    await expect(
      page.locator(`main a[href="/recruiter/companies/${fixture.companies.other.id}"]`),
    ).toBeVisible();
    await expect(page.locator(`main a[href="/recruiter/companies/${id}"]`)).toHaveCount(0);
  } finally {
    await r1.close();
    await r2.close();
  }
});

test('C6: stale ownership is a real 409, refreshes snapshot and never automatically retries', async ({
  page,
  context,
}) => {
  await signIn(page, fixture.users.admin, '/login', '/admin');
  const id = fixture.companies.owned.id;
  const snapshot = await company(context.request, id);
  const expectedOwnerUserIds = owners(snapshot).map((owner) => owner.user.id);
  expect(expectedOwnerUserIds).toEqual([fixture.users.recruiter1.id]);
  await page.goto(`/admin/companies/${id}`);
  const trigger = page.getByRole('button', { name: 'Transfer owner', exact: true });
  await trigger.click();
  await searchRecruiters(page, fixture.users.recruiter2.email);
  await chooseRecruiter(page, fixture.users.recruiter2);
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Reason', { exact: true }).fill('Reconfirm after ownership changes');
  await dialog.getByRole('radio', { name: 'Keep as recruiter', exact: true }).check();
  const concurrentTarget = fixture.users.pickerRecruiters[0];
  const concurrent = await context.request.patch(`/api/admin/companies/${id}/owner`, {
    headers: { Origin: origin },
    data: {
      newOwnerUserId: concurrentTarget.id,
      expectedOwnerUserIds,
      confirmation: 'TRANSFER_OWNER',
      previousOwnerAction: 'KEEP_AS_RECRUITER',
      reason: 'Concurrent isolated QA transfer',
    } satisfies OwnerMutation,
  });
  expect(concurrent.status()).toBe(200);
  const writes: OwnerMutation[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname.endsWith('/owner'))
      writes.push(request.postDataJSON() as OwnerMutation);
  });
  await submitOwner(page, 'Confirm transfer', 409);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('Company ownership has changed');
  await expect(dialog.getByText(concurrentTarget.email, { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('radio', { name: 'Keep as recruiter', exact: true }),
  ).not.toBeChecked();
  await expect(
    dialog.getByRole('radio', { name: 'Remove company access', exact: true }),
  ).not.toBeChecked();
  await expect(
    dialog.getByRole('button', { name: 'Confirm transfer', exact: true }),
  ).toBeDisabled();
  await expect(dialog.getByLabel('Reason', { exact: true })).toHaveValue(
    'Reconfirm after ownership changes',
  );
  expect(owners(await company(context.request, id)).map((owner) => owner.user.id)).toEqual([
    concurrentTarget.id,
  ]);
  await screenshot(page, 'ownership-conflict-desktop-en');
  expect(writes).toHaveLength(1);
  expect(writes[0].expectedOwnerUserIds).toEqual(expectedOwnerUserIds);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test('C7: mobile keyboard workspace, dialog focus and Vietnamese ownership labels', async ({
  page,
  context,
}) => {
  await signIn(page, fixture.users.admin, '/login', '/admin');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/companies');
  await page.getByRole('button', { name: 'Toggle Sidebar', exact: true }).click();
  const switcher = page.getByRole('button', { name: 'Switch workspace', exact: true });
  await switcher.focus();
  await page.keyboard.press('Enter');
  for (const name of ['Candidate workspace', 'Recruiter workspace', 'Admin workspace'])
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await screenshot(page, 'workspace-switcher-mobile-en');
  await page.keyboard.press('Escape');
  await expect(switcher).toBeFocused();
  await page.keyboard.press('Escape');
  await page.goto(`/admin/companies/${fixture.companies.ownerless.id}`);
  const trigger = page.getByRole('button', { name: 'Transfer owner', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  await searchRecruiters(page, fixture.users.recruiter2.email);
  await chooseRecruiter(page, fixture.users.recruiter2);
  const dialog = page.getByRole('dialog');
  for (const name of ['Keep as recruiter', 'Remove company access']) {
    await expect(dialog.getByRole('radio', { name, exact: true })).not.toBeChecked();
    await expect(dialog.getByRole('radio', { name, exact: true })).toBeVisible();
  }
  await dialog
    .getByLabel('Reason', { exact: true })
    .fill('Keyboard mobile review without mutation');
  await screenshot(page, 'ownership-transfer-mobile-en');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await locale(context, 'vi');
  await page.reload();
  await page.getByRole('button', { name: 'Chuyển Owner', exact: true }).click();
  await expect(dialog.getByLabel('Tìm nhà tuyển dụng', { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('combobox', { name: 'Chọn nhà tuyển dụng', exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('radio', { name: 'Giữ làm nhà tuyển dụng', exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('radio', { name: 'Thu hồi quyền truy cập công ty', exact: true }),
  ).toBeVisible();
  await screenshot(page, 'ownership-transfer-mobile-vi');
  await page.keyboard.press('Escape');
  // Check the public mobile menu's labels and hrefs as well as the private switcher.
  await page.goto('/jobs');
  await locale(context, 'en');
  await page.reload();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  for (const workspace of ['candidate', 'recruiter', 'admin'] as const) {
    await expect(
      page.getByRole('dialog').getByRole('button', {
        name: `${workspace[0].toUpperCase()}${workspace.slice(1)} workspace`,
        exact: true,
      }),
    ).toHaveAttribute('href', `/${workspace}`);
  }
  await screenshot(page, 'public-workspaces-mobile-en');
  await page.keyboard.press('Escape');
  await locale(context, 'vi');
  await page.goto('/admin/companies');
  await page.getByRole('button', { name: 'Chuyển đổi thanh bên', exact: true }).click();
  await page.getByRole('button', { name: 'Chuyển không gian làm việc', exact: true }).focus();
  await page.keyboard.press('Enter');
  for (const name of [
    'Không gian làm việc Ứng viên',
    'Không gian làm việc Nhà tuyển dụng',
    'Không gian làm việc Quản trị viên',
  ])
    await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await screenshot(page, 'workspace-switcher-mobile-vi');
  await page.keyboard.press('Escape');
});

test('C9: me outage and refresh 503 remain unavailable, then real retry recovers', async ({
  page,
  context,
}) => {
  await signIn(page, fixture.users.admin, '/login', '/admin');
  await page.route('**/api/auth/me', (route) => route.abort());
  await page.getByRole('link', { name: 'Companies', exact: true }).click();
  await expect(page.getByText('Workspace unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Companies', exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/login/);
  await screenshot(page, 'workspace-me-outage-desktop-en');
  await page.unroute('**/api/auth/me');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'hiresense.refresh')).toBe(
    true,
  );
  await context.clearCookies({ name: 'hiresense.access' });
  expect((await context.cookies()).some((cookie) => cookie.name === 'hiresense.refresh')).toBe(
    true,
  );
  let refreshAttempts = 0;
  await page.route('**/api/auth/refresh', async (route) => {
    expect(route.request().method()).toBe('POST');
    refreshAttempts += 1;
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Upstream unavailable' }),
    });
  });
  await page.getByRole('link', { name: 'Users', exact: true }).click();
  await expect(page.getByText('Workspace unavailable', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Users', exact: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/login/);
  expect(refreshAttempts).toBe(1);
  await page.unroute('**/api/auth/refresh');
  const refreshed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/api/auth/refresh' && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  expect((await refreshed).status()).toBe(201);
  await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toBeVisible();
  await expect(page).toHaveURL(`${origin}/admin/users`);
  expect(await identity(context.request)).toEqual(
    expect.objectContaining({
      id: fixture.users.admin.id,
      roles: ['ADMIN'],
      workspaces: ['candidate', 'recruiter', 'admin'],
    }),
  );
});

test('C8: disabling only an auxiliary QA account revokes its next workspace validation', async ({
  page,
  browser,
}) => {
  const auxiliary = fixture.users.pickerRecruiters[18];
  const admin = await authenticatedContext(browser, fixture.users.admin);
  try {
    await signIn(page, auxiliary);
    const response = await admin.request.patch(`/api/admin/users/${auxiliary.id}/status`, {
      headers: { Origin: origin },
      data: {
        status: 'DISABLED',
        confirmation: 'DISABLE',
        reason: 'Isolated workspace gate revocation verification',
      },
    });
    expect(response.status()).toBe(200);
    await page.getByRole('link', { name: 'Companies', exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/login' && url.searchParams.get('returnTo') === '/recruiter/companies',
    );
    await expect(page.getByRole('button', { name: 'Switch workspace', exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
    expect((await page.context().request.get('/api/auth/me')).status()).toBe(401);
    expect(await identity(admin.request)).toEqual(
      expect.objectContaining({ id: fixture.users.admin.id, roles: ['ADMIN'] }),
    );
  } finally {
    await admin.close();
  }
});
