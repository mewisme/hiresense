import { expect, test, type Page, type Route } from '@playwright/test';
import type { ApplicationMatchRunResponse } from '@hiresense/types';
import { installRealtime, json } from './helpers';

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
    errorCode: null,
    errorMessage: null,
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

interface RunState {
  finished: boolean;
  gets: number;
  posts: number;
}

async function installRestFixture(page: Page): Promise<RunState> {
  const state: RunState = { finished: false, gets: 0, posts: 0 };
  const stage = {
    id: 'Stage0000001',
    code: 'APPLIED',
    name: 'Applied',
    ordinal: 1,
    isTerminal: false,
    terminalOutcome: null,
  };
  const company = { id: companyId, name: 'Realtime Company', slug: 'realtime', status: 'ACTIVE' };
  await page.route('**/api/**', async (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/auth/me')
      return json(route, {
        user: {
          id: 'Recruiter001',
          email: 'recruiter@realtime.invalid',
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
    if (pathname === `/api/companies/${companyId}/recruitment-stages`) return json(route, [stage]);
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
          fullName: 'Realtime Candidate',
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
          resume: { id: 'Resume000001', name: 'Realtime CV' },
        },
      });
    if (pathname === `${base}/matching/current`)
      return json(route, match('RunA00000001', 'SUCCEEDED'));
    if (pathname === `${base}/matching/hybrid-runs` && route.request().method() === 'POST') {
      state.posts++;
      return json(
        route,
        { runId: 'RunB00000001', pipeline: 'matching-hybrid-v2', status: 'PENDING' },
        202,
      );
    }
    if (pathname === `${base}/matching/runs/RunB00000001`) {
      state.gets++;
      return json(route, match('RunB00000001', state.finished ? 'SUCCEEDED' : 'PROCESSING', 0));
    }
    if (pathname === `${base}/interviews` || pathname === `${base}/activity`)
      return json(route, []);
    return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
  });
  return state;
}

const rerun = (locale: string) => (locale === 'en' ? 'Re-run analysis' : 'Chạy lại phân tích');
const complete = (locale: string) => (locale === 'en' ? 'Analysis complete' : 'Phân tích hoàn tất');

for (const variant of [
  { locale: 'en', width: 1440, height: 900 },
  { locale: 'vi', width: 390, height: 844 },
] as const) {
  test.describe(`${variant.locale} ${variant.width}px realtime recruiter result`, () => {
    test.use({ viewport: { width: variant.width, height: variant.height } });
    test.beforeEach(async ({ context }) => {
      await context.addCookies([
        { name: 'NEXT_LOCALE', value: variant.locale, domain: 'localhost', path: '/' },
      ]);
    });

    async function start(page: Page) {
      const run = await installRestFixture(page);
      const rt = await installRealtime(page);
      await page.clock.install();
      await page.goto(path);
      await expect(page.getByText('Evidence for RunA00000001')).toBeVisible();
      await expect.poll(() => rt.subscribedTopics()).toContain(`application:${applicationId}`);
      await page.getByRole('button', { name: rerun(variant.locale), exact: true }).click();
      await expect.poll(() => run.gets).toBeGreaterThan(0);
      // The subscribe acknowledgement triggers one reconcile; let it settle.
      await page.clock.fastForward(500);
      return { run, rt };
    }

    test('live event completes exact run B with no fast polling', async ({ page }, testInfo) => {
      const { run, rt } = await start(page);
      // Healthy socket: nothing polls at the old 2s/3s cadence.
      const baseline = run.gets;
      await page.clock.fastForward(10_000);
      expect(run.gets).toBe(baseline);
      run.finished = true;
      rt.invalidate(`application:${applicationId}`, 'matching', applicationId);
      await page.clock.fastForward(500);
      await expect(page.getByText('Evidence for RunB00000001')).toBeVisible();
      await expect(page.getByText('Evidence for RunA00000001')).toHaveCount(0);
      await expect(page.getByText(complete(variant.locale), { exact: true })).toBeVisible();
      expect(run.posts).toBe(1);
      await page.screenshot({
        path: testInfo.outputPath(`live-${variant.locale}.png`),
        fullPage: true,
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    });

    test('event arriving during an in-flight refresh triggers one compensating refresh', async ({
      page,
    }) => {
      const { run, rt } = await start(page);
      rt.invalidate(`application:${applicationId}`, 'matching', applicationId);
      rt.invalidate(`application:${applicationId}`, 'matching', applicationId);
      await page.clock.fastForward(500);
      await expect.poll(() => run.gets).toBeGreaterThan(1);
      const settled = run.gets;
      await page.clock.fastForward(1000);
      expect(run.gets).toBeLessThanOrEqual(settled + 1);
    });

    test('socket outage falls back to 15s polling and survives past 180s', async ({ page }) => {
      const { run, rt } = await start(page);
      rt.outage();
      await page.clock.fastForward(1000);
      const before = run.gets;
      await page.clock.fastForward(15_000);
      await expect.poll(() => run.gets).toBeGreaterThan(before);
      for (let i = 0; i < 14; i++) await page.clock.fastForward(15_000); // > 200s
      const long = run.gets;
      run.finished = true;
      await page.clock.fastForward(15_000);
      await expect.poll(() => run.gets).toBeGreaterThan(long);
      await expect(page.getByText('Evidence for RunB00000001')).toBeVisible();
      await expect(page.getByText(complete(variant.locale), { exact: true })).toBeVisible();
    });

    test('a lost event is still reconciled by the 60s safety sweep on a healthy socket', async ({
      page,
    }) => {
      const { run } = await start(page);
      const baseline = run.gets;
      run.finished = true; // completion happens but no event is ever delivered
      await page.clock.fastForward(30_000);
      expect(run.gets).toBe(baseline);
      await page.clock.fastForward(35_000);
      await expect(page.getByText('Evidence for RunB00000001')).toBeVisible();
      await expect(page.getByText(complete(variant.locale), { exact: true })).toBeVisible();
    });
  });
}
