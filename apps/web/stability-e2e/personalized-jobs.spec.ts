import { expect, test, type Page, type Route } from '@playwright/test';

type Reason = { code: string; matchedSkillCount?: number };
type Meta = {
  status: 'APPLIED' | 'NO_PROFILE' | 'NO_SIGNALS';
  activityLearningEnabled: boolean;
  pendingCvCount: number;
};

const text = {
  en: {
    relevant: 'Relevant to you',
    newest: 'Newest first',
    oldest: 'Oldest first',
    sort: 'Sort jobs',
    search: 'Search jobs',
    skills: 'Matches 2 skills',
    searchInterest: 'Related to recent searches',
    notEnough: 'Not enough information to personalize yet. Showing the newest jobs.',
    updating: 'Updating from your CV',
    error: 'Unable to load jobs',
    retry: 'Retry',
    customize: 'Customize jobs',
    learn: 'Learn from job search activity',
    reset: 'Clear personalization history',
    confirmReset: 'Clear history',
  },
  vi: {
    relevant: 'Phù hợp với bạn',
    newest: 'Mới nhất trước',
    oldest: 'Cũ nhất trước',
    sort: 'Sắp xếp việc làm',
    search: 'Tìm kiếm việc làm',
    skills: 'Khớp 2 kỹ năng',
    searchInterest: 'Liên quan tìm kiếm gần đây',
    notEnough: 'Chưa đủ thông tin để cá nhân hóa, đang hiển thị việc làm mới nhất.',
    updating: 'Đang cập nhật từ CV',
    error: 'Không thể tải việc làm',
    retry: 'Thử lại',
    customize: 'Tùy chỉnh việc làm',
    learn: 'Học từ hoạt động tìm việc',
    reset: 'Xóa lịch sử cá nhân hóa',
    confirmReset: 'Xóa lịch sử',
  },
} as const;

function job(title: string, id: string, reasons: Reason[] | null) {
  const company = {
    id: 'Company0000X',
    name: 'Personal Fixture Co',
    slug: 'personal-fixture',
    description: null,
    websiteUrl: null,
    headquartersAddress: 'Hanoi',
    logoUrl: null,
  };
  return {
    id,
    slug: id.toLowerCase(),
    status: 'PUBLISHED',
    firstPublishedAt: '2026-11-01T00:00:00Z',
    company,
    version: {
      id: `Version${id}`,
      versionNo: 1,
      title,
      summary: `${title} summary`,
      description: 'fixture',
      responsibilities: null,
      requirements: [],
      benefits: [],
      softSkills: [],
      employmentType: 'FULL_TIME',
      workplaceType: 'REMOTE',
      experienceMinMonths: 0,
      experienceMaxMonths: 36,
      educationMinDegree: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      applicationDeadline: '2099-12-31T00:00:00Z',
      publishedAt: '2026-11-01T00:00:00Z',
      seniorityLevel: null,
      seniorityLabel: null,
      openings: null,
      genderRequirement: null,
      ageMin: null,
      ageMax: null,
      requirementTags: [],
      salaryNegotiable: false,
      salaryPeriod: null,
      salaryBasis: null,
      workingTime: [],
      howToApply: [],
      managementExperienceMonths: null,
      categories: [],
      industries: [],
      benefitTags: [],
      locations: [
        {
          displayName: 'Hanoi',
          city: 'Hanoi',
          region: null,
          countryCode: 'VN',
          streetAddress: null,
          ward: null,
          postalCode: null,
          addressText: null,
        },
      ],
      skills: [
        {
          skillId: 'Skill0000001',
          name: 'TypeScript',
          importance: 1,
          isRequired: true,
          weight: '1',
          minExperienceMonths: 0,
        },
      ],
    },
    ...(reasons ? { personalization: { reasons } } : {}),
  };
}

function listBody(items: ReturnType<typeof job>[], meta: Meta) {
  return {
    items,
    pagination: { page: 1, limit: 20, total: items.length, totalPages: 1 },
    personalization: meta,
  };
}

const APPLIED: Meta = { status: 'APPLIED', activityLearningEnabled: true, pendingCvCount: 0 };
const RELEVANT = job('Relevant Rust Engineer', 'JobRelevant01', [
  { code: 'SKILLS', matchedSkillCount: 2 },
  { code: 'SEARCH_INTEREST' },
]);

async function signIn(page: Page, id = 'User0000001') {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      json: {
        user: {
          id,
          email: 'candidate@qa.example',
          avatarUrl: null,
          roles: ['CANDIDATE'],
          workspaces: ['candidate'],
        },
        sessionId: 'Session00001',
      },
    }),
  );
}

type Api = {
  lists: URL[];
  posts: Record<string, unknown>[];
  patches: unknown[];
  deletes: number;
  postStatus: number;
  patchStatus: number;
  deleteStatus: number;
  prefs: { available: boolean; activityLearningEnabled: boolean; historyResetAt: string | null };
  onList: (route: Route, url: URL) => Promise<void>;
};

async function mockCandidateApi(page: Page, overrides: Partial<Api> = {}): Promise<Api> {
  const api: Api = {
    lists: [],
    posts: [],
    patches: [],
    deletes: 0,
    postStatus: 204,
    patchStatus: 200,
    deleteStatus: 204,
    prefs: { available: true, activityLearningEnabled: true, historyResetAt: null },
    onList: (route) => route.fulfill({ json: listBody([RELEVANT], APPLIED) }),
    ...overrides,
  };
  await page.route('**/api/candidates/me/jobs**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/search-signals')) {
      api.posts.push(JSON.parse(request.postData() ?? '{}'));
      await route.fulfill({
        status: api.postStatus,
        body: api.postStatus === 204 ? '' : '{"message":"x"}',
        contentType: 'application/json',
      });
    } else if (url.pathname.endsWith('/preferences')) {
      if (request.method() === 'PATCH') {
        api.patches.push(JSON.parse(request.postData() ?? '{}'));
        if (api.patchStatus === 200)
          api.prefs = { ...api.prefs, ...(api.patches.at(-1) as object) };
        await route.fulfill({
          status: api.patchStatus,
          json: api.patchStatus === 200 ? api.prefs : { message: 'fail' },
        });
      } else {
        await route.fulfill({ json: api.prefs });
      }
    } else if (url.pathname.endsWith('/history')) {
      api.deletes += 1;
      await route.fulfill({
        status: api.deleteStatus,
        body: api.deleteStatus === 204 ? '' : '{"message":"x"}',
        contentType: 'application/json',
      });
    } else {
      api.lists.push(url);
      await api.onList(route, url);
    }
  });
  return api;
}

async function chooseSort(page: Page, locale: 'en' | 'vi', label: string) {
  await page.getByRole('combobox', { name: text[locale].sort }).click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  for (const locale of ['en', 'vi'] as const) {
    const l = text[locale];
    test.describe(`${viewport.width}px ${locale}`, () => {
      test.use({ viewport });
      test.beforeEach(async ({ context, baseURL }) => {
        await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL! }]);
      });

      test('candidate hydration swaps public SSR for relevance; latest sticks in URL and reload', async ({
        page,
      }, testInfo) => {
        await signIn(page);
        const api = await mockCandidateApi(page);
        await page.goto('/jobs');
        await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
        await expect(page.getByText(l.skills, { exact: true })).toBeVisible();
        await expect(page.getByText(l.searchInterest, { exact: true })).toBeVisible();
        expect(api.lists).toHaveLength(1);
        expect(api.lists[0].searchParams.has('sort')).toBe(false);
        await expectNoOverflow(page);
        await page.screenshot({
          path: testInfo.outputPath(`relevance-${locale}-${viewport.width}.png`),
        });

        await chooseSort(page, locale, l.newest);
        await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe('latest');
        await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toBeVisible();
        await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toHaveCount(0);

        await page.reload();
        await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toBeVisible();
        expect(new URL(page.url()).searchParams.get('sort')).toBe('latest');

        await chooseSort(page, locale, l.oldest);
        await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe('oldest');
        await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toBeVisible();
        // Relevance is the candidate default, so choosing it clears the explicit sort.
        await chooseSort(page, locale, l.relevant);
        await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBeNull();
        await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
      });

      test('anonymous visitors keep public SSR, never call the candidate API, and have no relevance sort', async ({
        page,
      }) => {
        const candidateRequests: string[] = [];
        page.on('request', (request) => {
          if (new URL(request.url()).pathname.startsWith('/api/candidates/'))
            candidateRequests.push(request.url());
        });
        await page.goto('/jobs?sort=relevance');
        await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toBeVisible();
        await page.getByRole('combobox', { name: l.sort }).click();
        await expect(page.getByRole('option', { name: l.relevant, exact: true })).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expectNoOverflow(page);
        expect(candidateRequests).toEqual([]);
      });
    });
  }
}

test.describe('personalized jobs states (en, 1440px)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: baseURL! }]);
  });
  const l = text.en;

  test('no profile / no signals fall back to latest with a plain explanation', async ({ page }) => {
    await signIn(page);
    await mockCandidateApi(page, {
      onList: (route) =>
        route.fulfill({
          json: listBody([job('Fallback Latest Job', 'JobFallback01', [])], {
            status: 'NO_SIGNALS',
            activityLearningEnabled: true,
            pendingCvCount: 0,
          }),
        }),
    });
    await page.goto('/jobs');
    await expect(page.getByRole('link', { name: /Fallback Latest Job/ })).toBeVisible();
    await expect(page.getByText(l.notEnough, { exact: true })).toBeVisible();
    await expect(page.getByText(l.skills)).toHaveCount(0);
  });

  test('pending CV parse polls every 10s and stops once finished', async ({ page }) => {
    await page.clock.install();
    await signIn(page);
    let calls = 0;
    const api = await mockCandidateApi(page, {
      onList: (route) => {
        calls += 1;
        return route.fulfill({
          json:
            calls === 1
              ? listBody([job('Before Parse Job', 'JobBefore001', [])], {
                  status: 'NO_SIGNALS',
                  activityLearningEnabled: true,
                  pendingCvCount: 1,
                })
              : listBody([RELEVANT], APPLIED),
        });
      },
    });
    await page.goto('/jobs');
    await expect(page.getByText(l.updating, { exact: true })).toBeVisible();
    await page.clock.runFor(10_500);
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
    await expect(page.getByText(l.updating, { exact: true })).toHaveCount(0);
    const settled = api.lists.length;
    await page.clock.runFor(35_000);
    expect(api.lists.length).toBe(settled);
  });

  test('failure shows an error with Retry instead of silently showing latest', async ({ page }) => {
    await signIn(page);
    let calls = 0;
    await mockCandidateApi(page, {
      onList: (route) => {
        calls += 1;
        return calls === 1
          ? route.fulfill({ status: 503, json: { message: 'Upstream down' } })
          : route.fulfill({ json: listBody([RELEVANT], APPLIED) });
      },
    });
    await page.goto('/jobs');
    await expect(page.getByText(l.error, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toHaveCount(0);
    await page.getByRole('button', { name: l.retry }).click();
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
  });

  test('a slow relevance response never overwrites a later choice of latest', async ({ page }) => {
    await signIn(page);
    const { promise: release, resolve } = Promise.withResolvers<void>();
    const { promise: seen, resolve: observed } = Promise.withResolvers<void>();
    await mockCandidateApi(page, {
      onList: async (route) => {
        observed();
        await release;
        await route.fulfill({ json: listBody([RELEVANT], APPLIED) }).catch(() => undefined);
      },
    });
    await page.goto('/jobs');
    await seen;
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toHaveCount(0);
    await chooseSort(page, 'en', l.newest);
    await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toBeVisible();
    resolve();
    await page.waitForTimeout(500);
    await expect(page.getByRole('link', { name: /Alpha Backend Engineer/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toHaveCount(0);
  });

  test('search interest is recorded only on explicit actions and never blocks the search', async ({
    page,
  }) => {
    await signIn(page);
    const api = await mockCandidateApi(page, { postStatus: 500 });
    await page.goto('/jobs');
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
    const input = page.getByRole('textbox', { name: l.search, exact: true });
    await input.fill('Rust');
    await page.waitForTimeout(300);
    expect(api.posts).toEqual([]);
    await input.press('Enter');
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe('Rust');
    await expect.poll(() => api.posts.length).toBe(1);
    expect(api.posts[0]).toMatchObject({ q: 'Rust' });
    expect(api.posts[0]).not.toHaveProperty('page');
    expect(api.posts[0]).not.toHaveProperty('sort');
    // The failed POST did not break the list.
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
    await chooseSort(page, 'en', l.newest);
    await chooseSort(page, 'en', l.relevant);
    await page.reload();
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
    expect(api.posts).toHaveLength(1);
  });

  test('settings: success only after HTTP success, errors keep state, reset refetches', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const api = await mockCandidateApi(page);
    await page.goto('/jobs');
    await expect(page.getByRole('link', { name: /Relevant Rust Engineer/ })).toBeVisible();
    await page.getByRole('button', { name: l.customize }).click();
    const toggle = page.getByRole('switch', { name: l.learn });
    await expect(toggle).toBeChecked();
    await page.screenshot({ path: testInfo.outputPath('settings-390.png') });

    api.patchStatus = 500;
    await toggle.click();
    await expect.poll(() => api.patches.length).toBe(1);
    await expect(toggle).toBeChecked();
    await expect(page.locator('[role=dialog] p.text-destructive')).toBeVisible();

    api.patchStatus = 200;
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    expect(api.patches.at(-1)).toEqual({ activityLearningEnabled: false });

    const listsBefore = api.lists.length;
    await page.getByRole('button', { name: l.reset }).click();
    await page.getByRole('button', { name: l.confirmReset }).click();
    await expect.poll(() => api.deletes).toBe(1);
    await expect.poll(() => api.lists.length).toBeGreaterThan(listsBefore);
    await expectNoOverflow(page);
  });
});
