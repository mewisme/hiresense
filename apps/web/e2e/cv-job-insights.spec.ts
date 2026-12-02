import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { CvJobInsightsView } from '@hiresense/types';
import type { PublicJobListItem } from '../src/features/public/types';
import {
  candidateApplicationDetail,
  insightsView,
  longQuote,
  recruiterApplicationDetail,
  recruiterInsightsView,
  recruiterScoreRun,
  resumeEvidence,
} from './cv-job-insights-fixture';

const OUT = '../../.local/qa/frontend-audience-results';

async function setLocale(context: BrowserContext, locale: 'vi' | 'en') {
  await context.addCookies([
    { name: 'NEXT_LOCALE', value: locale, domain: 'localhost', path: '/' },
  ]);
}

async function seedSession(page: Page, roles: string[], workspaces: string[]) {
  // Registered first so every later, more specific route wins over it.
  failClosed(page);
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({
      json: {
        user: { id: 'user-qa', email: 'qa@example.com', avatarUrl: null, roles, workspaces },
        sessionId: 'Session00001',
      },
    }),
  );
}

/** Any API route not mocked by the test fails closed: nothing can reach a real backend. */
function failClosed(page: Page) {
  void page.route('**/api/**', (route) => route.abort());
}

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) };
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

const publicJob: PublicJobListItem = {
  id: 'job-1',
  slug: 'backend-engineer',
  status: 'PUBLISHED',
  firstPublishedAt: '2026-11-01T00:00:00.000Z',
  company: {
    id: 'comp-1',
    name: 'Tech Corp',
    slug: 'tech-corp',
    description: 'Tech company',
    websiteUrl: null,
    headquartersAddress: null,
    logoUrl: null,
  },
  version: {
    id: 'jv-1',
    versionNo: 1,
    title: 'Backend Engineer',
    summary: 'Build and run backend services.',
    description: 'Build and run backend services.',
    responsibilities: null,
    requirements: ['Operate Kubernetes workloads'],
    benefits: [],
    softSkills: [],
    employmentType: 'FULL_TIME',
    workplaceType: 'HYBRID',
    experienceMinMonths: null,
    experienceMaxMonths: null,
    educationMinDegree: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    applicationDeadline: null,
    publishedAt: '2026-11-01T00:00:00.000Z',
    seniorityLevel: null,
    seniorityLabel: null,
    openings: null,
    genderRequirement: null,
    ageMin: null,
    ageMax: null,
    requirementTags: [],
    salaryNegotiable: true,
    salaryPeriod: null,
    salaryBasis: null,
    workingTime: [],
    howToApply: [],
    managementExperienceMonths: null,
    categories: [],
    industries: [],
    benefitTags: [],
    locations: [],
    skills: [],
  },
};

function resumeItem(id: string, name: string, versionId: string, isDefault: boolean) {
  return {
    id,
    name,
    suggestedName: null,
    nameIsCustom: true,
    isDefault,
    currentVersionId: versionId,
    currentVersion: {
      id: versionId,
      versionNo: 1,
      createdAt: '2026-11-01T00:00:00.000Z',
      parseStatus: 'SUCCEEDED',
    },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

async function installJobPage(page: Page) {
  await page.route('**/api/jobs/job-1', (route) => route.fulfill(json(publicJob)));
  await page.route('**/api/jobs/job-1/related', (route) => route.fulfill(json({ items: [] })));
  await page.route('**/api/candidates/me', (route) => route.fulfill(json({ id: 'cand-1' })));
  await page.route('**/api/candidates/me/saved-jobs/job-1', (route) =>
    route.fulfill(json({ saved: false })),
  );
  await page.route('**/api/resumes', (route) =>
    route.fulfill(
      json([resumeItem('r-a', 'CV A', 'rv-a', true), resumeItem('r-b', 'CV B', 'rv-b', false)]),
    ),
  );
}

test.describe('CV–job insights', () => {
  test('JD preview follows the selected CV, never blocks apply, and a late reply for CV A never shows under CV B', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE'], ['candidate']);
    await installJobPage(page);

    const posts: string[] = [];
    const applies: Array<{ resumeVersionId: string }> = [];
    const { promise: gateA, resolve: releaseA } = Promise.withResolvers<void>();
    const alphaView = insightsView({
      resumeVersionId: 'rv-a',
      strengths: [
        {
          code: 'REQUIREMENT_SUPPORTED',
          target: { kind: 'REQUIREMENT', text: 'Alpha only skill', priority: 'REQUIRED' },
          citations: [
            { source: 'RESUME', quote: 'alpha quote' },
            { source: 'JOB', quote: 'job quote' },
          ],
        },
      ],
    });
    await page.route('**/api/candidates/me/jobs/job-1/fit**', async (route) => {
      const request = route.request();
      if (request.method() === 'GET') {
        const version = new URL(request.url()).searchParams.get('resumeVersionId') ?? '';
        await route.fulfill(
          json(
            insightsView({
              status: 'NOT_REQUESTED',
              id: null,
              resumeVersionId: version,
              strengths: [],
              relatedStrengths: [],
              clarifications: [],
            }),
          ),
        );
        return;
      }
      const body = request.postDataJSON() as { resumeVersionId: string };
      posts.push(body.resumeVersionId);
      if (body.resumeVersionId === 'rv-a') {
        await gateA;
        await route.fulfill(json(alphaView, 202));
        return;
      }
      await route.fulfill(
        json(
          insightsView({
            resumeVersionId: 'rv-b',
            status: 'PROCESSING',
            strengths: [],
            relatedStrengths: [],
            clarifications: [],
          }),
          202,
        ),
      );
    });
    await page.route('**/api/jobs/job-1/applications', async (route) => {
      applies.push(route.request().postDataJSON() as { resumeVersionId: string });
      await route.fulfill(json({ id: 'app-new' }, 201));
    });

    await page.goto('/jobs/job-1');
    const panel = page.getByTestId('cv-job-insights');
    const request = page.getByRole('button', { name: 'Xem điểm mạnh của CV với vị trí này' });
    await expect(request).toBeVisible();
    // Reading by itself never posts.
    expect(posts).toEqual([]);

    await request.click();
    await expect.poll(() => posts).toEqual(['rv-a']);

    // Switch to CV B while A is still in flight.
    await page.locator('#resumeVersion').click();
    await page.getByRole('option', { name: /CV B/ }).click();
    releaseA();
    await expect(panel.getByText('Alpha only skill')).toHaveCount(0);

    // B: nothing from A is shown; pending never disables applying.
    const apply = page.getByRole('button', { name: 'Nộp đơn ứng tuyển' });
    await expect(apply).toBeEnabled();
    await page.getByRole('button', { name: 'Xem điểm mạnh của CV với vị trí này' }).click();
    await expect(panel).toContainText('Đang xem xét CV và mô tả công việc');
    await expect(panel.getByText('Alpha only skill')).toHaveCount(0);
    await expect(apply).toBeEnabled();
    expect(posts).toEqual(['rv-a', 'rv-b']);
    // No score or fit level anywhere in the preview.
    await expect(page.getByText(/\d+\s?%|\/100/)).toHaveCount(0);

    await apply.click();
    await expect.poll(() => applies).toEqual([{ resumeVersionId: 'rv-b', coverLetter: null }]);
  });

  test('Preview summary stays short with a disclaimer and quotes in disclosure (desktop and mobile)', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE'], ['candidate']);
    await installJobPage(page);
    await page.route('**/api/candidates/me/jobs/job-1/fit**', (route) =>
      route.fulfill(json(insightsView({ resumeVersionId: 'rv-a' }))),
    );

    for (const size of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.goto('/jobs/job-1');
      const panel = page.getByTestId('cv-job-insights');
      await expect(panel).toContainText(
        'CV của bạn có bằng chứng liên quan đến: Kubernetes operations',
      );
      await expect(panel).toContainText('Bắt buộc');
      await expect(panel).toContainText('không phải quyết định tuyển dụng');
      // Related + clarification are separate, quotes are hidden until opened.
      await expect(panel).toContainText('Điểm cộng liên quan');
      await expect(panel).toContainText('Điều có thể làm rõ thêm');
      await expect(panel.getByText(resumeEvidence)).toBeHidden();
      const toggles = panel.getByRole('button', { name: 'Xem trích dẫn' });
      await toggles.nth(1).focus();
      await page.keyboard.press('Enter');
      await expect(panel.getByText(longQuote.slice(0, 40))).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${OUT}/jd-preview-${size.width}.png` });
    }
  });

  test('English copy, empty and error states are neutral, keep Apply usable and retry only re-reads', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'en');
    await seedSession(page, ['CANDIDATE'], ['candidate']);
    await installJobPage(page);
    let reads = 0;
    let posts = 0;
    await page.route('**/api/candidates/me/jobs/job-1/fit**', async (route) => {
      if (route.request().method() === 'POST') {
        posts += 1;
        await route.fulfill(json({}, 500));
        return;
      }
      reads += 1;
      if (reads === 1) await route.fulfill(json({ message: 'boom' }, 500));
      else
        await route.fulfill(
          json(
            insightsView({
              status: 'UNAVAILABLE',
              id: null,
              strengths: [],
              relatedStrengths: [],
              clarifications: [],
            }),
          ),
        );
    });

    await page.goto('/jobs/job-1');
    const panel = page.getByTestId('cv-job-insights');
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Submit application' })).toBeEnabled();
    await panel.getByRole('button', { name: 'Reload' }).click();
    await expect(panel).toContainText(
      'This cannot be reviewed right now. You can still apply as usual.',
    );
    expect(posts).toBe(0);
    await expect(page.getByRole('button', { name: 'Submit application' })).toBeEnabled();
  });

  test('Application pages: candidate and recruiter share the same grounded summary; recruiter score lives behind details; reviewer cannot request', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE', 'RECRUITER'], ['candidate', 'recruiter']);
    const inferencePosts: string[] = [];
    await page.route('**/api/companies/comp-1/**', (route) => route.fulfill(json({}, 404)));
    await page.route('**/api/candidates/me/applications/app-qa-1', (route) =>
      route.fulfill(json(candidateApplicationDetail('app-qa-1'))),
    );
    await page.route('**/api/candidates/me/applications/app-qa-1/matching/current', (route) =>
      route.fulfill(json(insightsView({ resumeVersionId: 'rv-1' }))),
    );
    await page.route('**/api/candidates/me/applications/app-qa-1/matching/requests', (route) => {
      inferencePosts.push('candidate');
      return route.fulfill(json(insightsView(), 202));
    });
    for (const suffix of ['interviews', 'events', 'activity']) {
      await page.route(`**/api/candidates/me/applications/app-qa-1/${suffix}`, (route) =>
        route.fulfill(json([])),
      );
    }
    await page.route('**/api/companies/comp-1/applications/app-qa-1', (route) =>
      route.fulfill(json(recruiterApplicationDetail('app-qa-1'))),
    );
    await page.route('**/api/companies/comp-1/recruitment-stages', (route) =>
      route.fulfill(json([])),
    );
    await page.route('**/api/companies/comp-1/applications/app-qa-1/view', (route) =>
      route.fulfill(json({})),
    );
    await page.route('**/api/companies/comp-1/applications/app-qa-1/matching/current', (route) =>
      route.fulfill(json(recruiterScoreRun)),
    );
    await page.route('**/api/companies/comp-1/applications/app-qa-1/matching/insights', (route) =>
      route.fulfill(json(recruiterInsightsView())),
    );
    await page.route(
      '**/api/companies/comp-1/applications/app-qa-1/matching/insights/requests',
      (route) => {
        inferencePosts.push('recruiter');
        return route.fulfill(json(recruiterInsightsView(), 202));
      },
    );

    // Candidate: summary after header/interviews/activity, no breakdown.
    await page.goto('/candidate/applications/app-qa-1');
    const candidatePanel = page.getByTestId('cv-job-insights');
    await expect(candidatePanel).toContainText('Kubernetes operations');
    const candidateText = await candidatePanel.innerText();

    // Recruiter: same positives, score hidden until the detailed analysis is opened.
    await page.goto('/recruiter/companies/comp-1/applications/app-qa-1');
    const recruiterPanel = page.getByTestId('cv-job-insights');
    await expect(recruiterPanel).toContainText('Kubernetes operations');
    await expect(recruiterPanel).toContainText('CV có bằng chứng liên quan đến');
    await expect(recruiterPanel).toContainText('Điểm mạnh so với vị trí');
    expect(candidateText).not.toContain('Điểm mạnh so với vị trí');
    await expect(page.getByText(/88[.,]5/)).toBeHidden();
    await recruiterPanel.getByRole('button', { name: /Xem từng yêu cầu/ }).click();
    await expect(recruiterPanel.getByText('AWS certification').first()).toBeVisible();
    await page.getByRole('button', { name: 'Xem phân tích chi tiết' }).click();
    await expect(page.getByText(/88[.,]5/).first()).toBeVisible();
    // Summaries already exist: nothing was requested.
    expect(inferencePosts).toEqual([]);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({ path: `${OUT}/recruiter-insights-1440.png` });

    // REVIEWER: canRequest=false and NOT_REQUESTED → neutral text, no button, no POST.
    await page.route('**/api/companies/comp-1/applications/app-qa-1/matching/insights', (route) =>
      route.fulfill(
        json(
          recruiterInsightsView({
            status: 'NOT_REQUESTED',
            id: null,
            strengths: [],
            relatedStrengths: [],
            clarifications: [],
            requirements: [],
            canRequest: false,
          }),
        ),
      ),
    );
    await page.reload();
    await expect(page.getByTestId('cv-job-insights')).toContainText(
      'Tóm tắt điểm mạnh chưa được chuẩn bị cho hồ sơ này.',
    );
    await expect(page.getByRole('button', { name: 'Chuẩn bị tóm tắt điểm mạnh' })).toHaveCount(0);
    expect(inferencePosts).toEqual([]);
  });

  test('Application states: pending/failed/waiting are neutral; retry only when canRetry; no POST loop', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE'], ['candidate']);
    let current: CvJobInsightsView = insightsView({
      status: 'FAILED',
      canRetry: true,
      strengths: [],
      relatedStrengths: [],
      clarifications: [],
    });
    let posts = 0;
    await page.route('**/api/candidates/me/applications/app-qa-1', (route) =>
      route.fulfill(json(candidateApplicationDetail('app-qa-1'))),
    );
    await page.route('**/api/candidates/me/applications/app-qa-1/matching/current', (route) =>
      route.fulfill(json(current)),
    );
    await page.route('**/api/candidates/me/applications/app-qa-1/matching/requests', (route) => {
      posts += 1;
      current = insightsView({
        status: 'PROCESSING',
        strengths: [],
        relatedStrengths: [],
        clarifications: [],
      });
      return route.fulfill(json(current, 202));
    });
    for (const suffix of ['interviews', 'events', 'activity']) {
      await page.route(`**/api/candidates/me/applications/app-qa-1/${suffix}`, (route) =>
        route.fulfill(json([])),
      );
    }

    await page.goto('/candidate/applications/app-qa-1');
    const panel = page.getByTestId('cv-job-insights');
    await expect(panel).toContainText('Chưa thể tạo tóm tắt lần này');
    await page.waitForTimeout(1500);
    expect(posts).toBe(0);
    await panel.getByRole('button', { name: 'Thử lại' }).click();
    await expect(panel).toContainText('Đang xem xét CV và mô tả công việc');
    expect(posts).toBe(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${OUT}/candidate-insights-pending-390.png` });
    await expectNoHorizontalOverflow(page);

    // No retry button when the run cannot be retried.
    current = insightsView({
      status: 'FAILED',
      canRetry: false,
      strengths: [],
      relatedStrengths: [],
      clarifications: [],
    });
    await page.reload();
    await expect(panel).toContainText('Chưa thể tạo tóm tắt lần này');
    await expect(panel.getByRole('button', { name: 'Thử lại' })).toHaveCount(0);

    current = insightsView({
      status: 'WAITING_FOR_CV',
      id: null,
      strengths: [],
      relatedStrengths: [],
      clarifications: [],
    });
    await page.reload();
    await expect(panel).toContainText('CV đang được phân tích');
    await expect(panel.getByText('Quản lý CV')).toBeVisible();
    expect(posts).toBe(1);
  });
});
