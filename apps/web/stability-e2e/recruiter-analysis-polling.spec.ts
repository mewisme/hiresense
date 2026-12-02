import { expect, test, type Page, type Route } from '@playwright/test';
import type { ApplicationMatchRunResponse } from '@hiresense/types';

const companyId = 'Company00001';
const applicationId = 'Apply0000001';
const base = `/api/companies/${companyId}/applications/${applicationId}`;
const path = `/recruiter/companies/${companyId}/applications/${applicationId}`;
const timestamp = '2026-11-13T08:00:00.000Z';

function match(
  id: string,
  status: ApplicationMatchRunResponse['status'],
  score: number | null = 85,
): ApplicationMatchRunResponse {
  return {
    id,
    applicationId,
    resumeParseRunId: 'Parse0000001',
    jobVersionId: 'Version00001',
    pipelineVersionId: 'Pipeline0001',
    status,
    overallScore: score,
    startedAt: timestamp,
    completedAt: status === 'SUCCEEDED' ? timestamp : null,
    errorCode: status === 'FAILED' ? 'PRIVATE_BACKEND_ERROR' : null,
    errorMessage: status === 'FAILED' ? 'PRIVATE_MODEL_DIAGNOSTIC' : null,
    createdAt: timestamp,
    pipeline: {
      id: 'Pipeline0001',
      code: 'matching-hybrid-v2',
      pipelineType: 'MATCHING',
      semanticVersion: '2.0.0',
      codeRevision: null,
    },
    explainability: {
      kind: 'HYBRID',
      scoreMeaning: 'DECISION_SUPPORT_FIT',
      semanticModel: null,
      warnings: [],
    },
    resumeParseRun: {
      id: 'Parse0000001',
      status: 'SUCCEEDED',
      detectedLanguage: 'en',
      startedAt: timestamp,
      completedAt: timestamp,
      createdAt: timestamp,
    },
    components: [],
    skills: [
      {
        status: 'MATCHED',
        signal: 'EXACT',
        similarityScore: null,
        evidenceText: `Evidence for ${id}`,
        requirement: {
          jobVersionSkillId: 'JobSkill0001',
          skillId: 'Skill0000001',
          name: 'TypeScript',
          normalizedName: 'typescript',
          importance: 'REQUIRED',
          isRequired: true,
          weight: '1',
          minExperienceMonths: null,
        },
        resumeSkill: {
          skillId: 'Skill0000001',
          name: 'TypeScript',
          normalizedName: 'typescript',
          confidence: '1',
        },
      },
    ],
  };
}

async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function installPrivateFixture(page: Page, onRun: (route: Route) => Promise<void>) {
  let posts = 0;
  let currentReads = 0;
  const stage = {
    id: 'Stage0000001',
    code: 'APPLIED',
    name: 'Applied',
    ordinal: 1,
    isTerminal: false,
    terminalOutcome: null,
  };
  const company = { id: companyId, name: 'Stability Company', slug: 'stability', status: 'ACTIVE' };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    if (pathname === '/api/auth/me')
      return json(route, {
        user: {
          id: 'Recruiter001',
          email: 'recruiter@stability.invalid',
          roles: ['RECRUITER'],
          workspaces: ['candidate', 'recruiter'],
          avatarUrl: null,
        },
        sessionId: 'Session00001',
      });
    if (pathname === '/api/companies/me')
      return json(route, [
        { id: 'Member000001', role: 'OWNER', status: 'ACTIVE', joinedAt: timestamp, company },
      ]);
    if (pathname === `/api/companies/${companyId}`)
      return json(route, {
        company,
        membership: { id: 'Member000001', role: 'OWNER', status: 'ACTIVE' },
        accessScope: 'COMPANY_MEMBER',
        permissions: { canManageCompany: true, canManageJobs: true },
      });
    if (pathname === `/api/companies/${companyId}/recruitment-stages`)
      return json(route, [
        stage,
        { ...stage, id: 'Stage0000002', code: 'SCREENING', name: 'Screening', ordinal: 2 },
      ]);
    if (pathname === base)
      return json(route, {
        id: applicationId,
        jobId: 'Job000000001',
        jobVersionId: 'Version00001',
        resumeVersionId: 'ResumeVer001',
        coverLetter: null,
        appliedAt: timestamp,
        withdrawnAt: null,
        currentStage: stage,
        candidate: {
          id: 'Candidate001',
          fullName: 'Stability Candidate',
          headline: 'Backend developer',
        },
        company,
        job: { id: 'Job000000001', slug: 'backend-developer', status: 'PUBLISHED' },
        jobVersion: {
          id: 'Version00001',
          versionNo: 1,
          title: 'Backend Developer',
          summary: null,
          employmentType: 'FULL_TIME',
          workplaceType: 'REMOTE',
        },
        resumeVersion: {
          id: 'ResumeVer001',
          versionNo: 1,
          resume: { id: 'Resume000001', name: 'Stability CV' },
        },
      });
    if (pathname === `${base}/matching/current`) {
      currentReads++;
      return json(route, match('RunA00000001', 'SUCCEEDED'));
    }
    if (pathname === `${base}/matching/hybrid-runs` && route.request().method() === 'POST') {
      posts++;
      return json(
        route,
        { runId: 'RunB00000001', pipeline: 'matching-hybrid-v2', status: 'PENDING' },
        202,
      );
    }
    if (pathname === `${base}/matching/runs/RunB00000001`) return onRun(route);
    if (pathname === `${base}/stage` && route.request().method() === 'PATCH')
      return json(route, {});
    if (pathname === `${base}/interviews` || pathname === `${base}/activity`)
      return json(route, []);
    // Every unmatched private request is stopped here, never forwarded to a live API.
    return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
  });
  return { posts: () => posts, currentReads: () => currentReads };
}

for (const variant of [
  { locale: 'en', width: 1440, height: 900, score: 0 },
  { locale: 'vi', width: 390, height: 844, score: null },
] as const) {
  test.describe(`${variant.locale} ${variant.width}px recruiter analysis`, () => {
    test.use({ viewport: { width: variant.width, height: variant.height } });
    test.beforeEach(async ({ context }) => {
      await context.addCookies([
        { name: 'NEXT_LOCALE', value: variant.locale, domain: 'localhost', path: '/' },
      ]);
    });

    test('follows only returned B beyond eight seconds; stage reload cannot restore current A', async ({
      page,
    }, testInfo) => {
      let gets = 0;
      let finished = false;
      const fixture = await installPrivateFixture(page, async (route) => {
        gets++;
        await json(
          route,
          match('RunB00000001', finished ? 'SUCCEEDED' : 'PROCESSING', variant.score),
        );
      });
      await page.clock.install();
      await page.goto(path);
      await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
      await page
        .getByRole('button', {
          name: variant.locale === 'en' ? 'Re-run analysis' : 'Chạy lại phân tích',
          exact: true,
        })
        .click();
      await expect.poll(() => gets).toBe(1);
      const progress =
        variant.locale === 'en'
          ? 'Analysis in progress. Results will update when it finishes.'
          : 'Đang phân tích. Kết quả sẽ được cập nhật khi hoàn tất.';
      await expect(page.getByText(progress)).toBeVisible();
      await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
      for (let i = 2; i <= 6; i++) {
        await page.clock.fastForward(15_000);
        await expect.poll(() => gets).toBe(i);
      }
      await expect(
        page.getByText(variant.locale === 'en' ? 'Analysis complete' : 'Phân tích hoàn tất', {
          exact: true,
        }),
      ).toHaveCount(0);
      await page
        .getByRole('button', {
          name: variant.locale === 'en' ? 'Update stage' : 'Cập nhật giai đoạn',
          exact: true,
        })
        .click();
      await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
      expect(fixture.currentReads()).toBe(1);
      finished = true;
      await page.clock.fastForward(15_000);
      await expect(page.getByText('Evidence for RunB00000001')).toBeVisible();
      await expect(page.getByText('Evidence for RunA00000001')).toHaveCount(0);
      await expect(
        page.getByText(variant.locale === 'en' ? 'Analysis complete' : 'Phân tích hoàn tất', {
          exact: true,
        }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`analysis-success-${variant.locale}.png`),
        fullPage: true,
      });
      await page.clock.fastForward(10_000);
      expect(gets).toBe(7);
      expect(fixture.posts()).toBe(1);
    });

    test('transport retry GETs same B and terminal failure retains A without exposing diagnostics', async ({
      page,
    }, testInfo) => {
      let gets = 0;
      const fixture = await installPrivateFixture(page, async (route) => {
        gets++;
        if (gets === 1) return json(route, { message: 'PRIVATE_MODEL_DIAGNOSTIC' }, 503);
        return json(route, match('RunB00000001', 'FAILED'));
      });
      await page.clock.install();
      await page.goto(path);
      await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
      await page
        .getByRole('button', {
          name: variant.locale === 'en' ? 'Re-run analysis' : 'Chạy lại phân tích',
          exact: true,
        })
        .click();
      const retry = page.getByRole('button', {
        name: variant.locale === 'en' ? 'Retry progress update' : 'Thử cập nhật tiến độ',
        exact: true,
      });
      await expect(retry).toBeVisible();
      await expect(
        page.getByText(
          variant.locale === 'en'
            ? 'Unable to update analysis progress.'
            : 'Không thể cập nhật tiến độ phân tích.',
          { exact: true },
        ),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`analysis-status-error-${variant.locale}.png`),
        fullPage: true,
      });
      await page.clock.fastForward(10_000);
      expect(gets).toBe(1);
      await retry.click();
      await expect(
        page.getByText(variant.locale === 'en' ? 'Analysis failed' : 'Phân tích thất bại', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
      await expect(page.getByText('PRIVATE_MODEL_DIAGNOSTIC')).toHaveCount(0);
      await expect(page.getByText('PRIVATE_BACKEND_ERROR')).toHaveCount(0);
      await expect(
        page.getByText(variant.locale === 'en' ? 'Analysis complete' : 'Phân tích hoàn tất', {
          exact: true,
        }),
      ).toHaveCount(0);
      expect(fixture.posts()).toBe(1);
      expect(gets).toBe(2);
    });
  });
}

test('late B response after navigating away cannot complete or toast on another application', async ({
  page,
  context,
}) => {
  await context.addCookies([{ name: 'NEXT_LOCALE', value: 'en', domain: 'localhost', path: '/' }]);
  const { promise: deferred, resolve: release } = Promise.withResolvers<void>();
  let requested = false;
  await installPrivateFixture(page, async (route) => {
    requested = true;
    await deferred;
    await json(route, match('RunB00000001', 'SUCCEEDED')).catch(() => {});
  });
  const nextBase = `/api/companies/${companyId}/applications/Apply0000002`;
  await page.route(`**${nextBase}`, (route) =>
    json(route, {
      id: 'Apply0000002',
      jobId: 'Job000000001',
      currentStage: {
        id: 'Stage0000001',
        code: 'HIRED',
        name: 'Hired',
        ordinal: 6,
        isTerminal: true,
        terminalOutcome: 'HIRED',
      },
      candidate: { fullName: 'Second Stability Candidate', headline: null },
      company: { name: 'Stability Company' },
      jobVersion: { title: 'Second Role' },
      resumeVersion: { versionNo: 1, resume: { name: 'Second CV' } },
      withdrawnAt: null,
    }),
  );
  await page.route(`**${nextBase}/matching/current`, (route) =>
    json(route, match('RunC00000001', 'SUCCEEDED')),
  );
  await page.goto(path);
  await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
  await page.getByRole('button', { name: 'Re-run analysis', exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  await page.goto(`/recruiter/companies/${companyId}/applications/Apply0000002`);
  await expect(page.getByRole('heading', { name: 'Second Stability Candidate' })).toBeVisible();
  release();
  await expect(page.getByText('Evidence for RunC00000001')).toBeVisible();
  await expect(page.getByText('Evidence for RunB00000001')).toHaveCount(0);
  await expect(page.getByText('Analysis complete', { exact: true })).toHaveCount(0);
});
