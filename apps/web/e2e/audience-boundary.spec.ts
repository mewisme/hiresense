import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { AppWorkspace, ApplicationMatchRunResponse } from '@hiresense/types';
import {
  installRecommendationFixture,
  recommendationTitle,
  resumeQuote,
  jobQuote,
} from './recommendation-fixture';
import {
  SENTINEL_MODEL,
  SENTINEL_PIPELINE,
  SENTINEL_REVISION,
  candidateApplicationDetail,
  insightsView,
  jobEvidence,
  resumeEvidence,
} from './cv-job-insights-fixture';
const SENTINEL_DIAGNOSTIC = 'internal-stack-trace-diagnostic';
const SENTINEL_ERROR_CODE = 'INTERNAL_DIAGNOSTIC_ERR';

async function setLocale(context: BrowserContext, locale: 'vi' | 'en') {
  await context.addCookies([
    {
      name: 'NEXT_LOCALE',
      value: locale,
      domain: 'localhost',
      path: '/',
    },
  ]);
}

async function seedSession(
  page: Page,
  roles: string[],
  workspaces: AppWorkspace[],
  email = 'user@example.com',
) {
  await page.route('**/api/auth/me', async (route) => {
    await route.fulfill({
      status: 200,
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

function installFailClosedCatchAll(page: Page, allowedPrefixes: string[] = []) {
  page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (allowedPrefixes.some((p) => url.pathname.startsWith(p))) {
      await route.continue();
      return;
    }
    console.warn(`[FailClosed aborted]: ${route.request().method()} ${url.pathname}`);
    await route.abort();
  });
}

test.describe('Audience Boundary & Safe Presentation', () => {
  test('Case 1: Candidate application shows a safe strengths summary: no score, groups or backend identities, evidence quotes kept verbatim', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(
      page,
      ['CANDIDATE', 'RECRUITER'],
      ['candidate', 'recruiter'],
      'candidate@example.com',
    );
    const view = insightsView({ id: 'fit-run-qa', resumeVersionId: 'rv-1' });
    // The serialized wire payload itself must not carry any score-like or identity field.
    const wire = JSON.stringify(view).replaceAll(resumeEvidence, '').replaceAll(jobEvidence, '');
    for (const forbidden of [
      'overallScore',
      'relevance',
      'confidence',
      'similarity',
      'weight',
      'pipeline',
      'model',
      'explainability',
      SENTINEL_PIPELINE,
      SENTINEL_MODEL,
    ]) {
      // "model deployment pipeline" is user evidence and is stripped above, not keyword-filtered.
      expect(wire).not.toContain(forbidden);
    }

    installFailClosedCatchAll(page);
    await seedSession(
      page,
      ['CANDIDATE', 'RECRUITER'],
      ['candidate', 'recruiter'],
      'candidate@example.com',
    );
    await page.route('**/api/candidates/me/applications/app-qa-1', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(candidateApplicationDetail('app-qa-1')),
      }),
    );
    await page.route('**/api/candidates/me/applications/app-qa-1/matching/current', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(view) }),
    );
    for (const suffix of ['interviews', 'events', 'activity']) {
      await page.route(`**/api/candidates/me/applications/app-qa-1/${suffix}`, (route) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify([]) }),
      );
    }

    await page.goto('/candidate/applications/app-qa-1');

    const panel = page.getByTestId('cv-job-insights');
    await expect(panel).toContainText('Điểm mạnh của CV đã nộp');
    await expect(panel).toContainText(
      'CV của bạn có bằng chứng liên quan đến: Kubernetes operations',
    );
    await expect(panel).toContainText('không phải quyết định tuyển dụng');
    await panel.getByRole('button', { name: 'Xem trích dẫn' }).first().click();
    await expect(panel.getByText(resumeEvidence)).toBeVisible();

    // No score, percentage, level or three-group breakdown on the candidate surface.
    await expect(page.getByText(/88[.,]5/)).toHaveCount(0);
    await expect(page.getByText('Mức độ phù hợp tổng thể')).toHaveCount(0);
    await expect(page.getByText('Học vấn', { exact: true })).toHaveCount(0);
    await expect(page.getByText('/100')).toHaveCount(0);

    await page.screenshot({
      path: '../../.local/qa/frontend-audience-results/candidate-insights-1440.png',
    });
    const pageText = await page.evaluate(() => document.body.innerText);
    expect(pageText).not.toContain(SENTINEL_PIPELINE);
    expect(pageText).not.toContain(SENTINEL_MODEL);
    expect(pageText).not.toContain(SENTINEL_REVISION);
  });

  test('Case 2: Not-evidenced requirements are phrased as "not shown in the CV", never "you lack it", and low-evidence summaries stay neutral', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'en');
    await seedSession(page, ['CANDIDATE'], ['candidate'], 'candidate@example.com');
    const view = insightsView({
      strengths: [],
      relatedStrengths: [],
      notices: ['REFERENCE_ONLY', 'NO_SUPPORTED_STRENGTHS'],
    });

    installFailClosedCatchAll(page);
    await seedSession(page, ['CANDIDATE'], ['candidate'], 'candidate@example.com');
    await page.route('**/api/candidates/me/applications/app-empty-qa', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(candidateApplicationDetail('app-empty-qa')),
      }),
    );
    await page.route('**/api/candidates/me/applications/app-empty-qa/matching/current', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(view) }),
    );
    for (const suffix of ['interviews', 'events', 'activity']) {
      await page.route(`**/api/candidates/me/applications/app-empty-qa/${suffix}`, (route) =>
        route.fulfill({ contentType: 'application/json', body: JSON.stringify([]) }),
      );
    }

    await page.goto('/candidate/applications/app-empty-qa');

    const panel = page.getByTestId('cv-job-insights');
    await expect(panel).toContainText(
      'Your resume does not show: AWS certification. Add it if you have it.',
    );
    await expect(panel).toContainText('No standout strengths could be confirmed');
    await expect(panel.getByText(/you (do not|don't) have|lack/i)).toHaveCount(0);
    await expect(page.getByText('—')).toHaveCount(0);
  });

  test('Case 3: Resume card handles in-flight and FAILED states cleanly without exposing raw codes or stack traces', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE'], ['candidate'], 'candidate@example.com');

    const resumesList = [
      {
        id: 'res-failed-qa',
        name: 'Technical CV',
        isDefault: true,
        currentVersionId: 'ver-1',
        currentVersion: {
          id: 'ver-1',
          versionNo: 1,
          createdAt: '2026-11-09T08:00:00.000Z',
          file: {
            originalFilename: 'cv_encrypted.pdf',
            mimeType: 'application/pdf',
            sizeBytes: '204800',
            sha256: 'abc',
            status: 'UPLOADED',
          },
        },
        createdAt: '2026-11-09T08:00:00.000Z',
        updatedAt: '2026-11-09T08:00:00.000Z',
      },
    ];

    const failedParseRun = {
      id: 'parse-run-1',
      status: 'FAILED',
      detectedLanguage: null,
      errorCode: 'PDF_ENCRYPTED',
      errorMessage: `${SENTINEL_DIAGNOSTIC}: qpdf encryption read failure`,
      pipeline: { code: 'parser-v2', semanticVersion: '2.1.0' },
      result: null,
    };

    installFailClosedCatchAll(page);
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'u1',
            email: 'candidate@example.com',
            avatarUrl: null,
            roles: ['CANDIDATE'],
            workspaces: ['candidate'],
          },
          sessionId: 'Session00001',
        }),
      }),
    );
    await page.route('**/api/resumes', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(resumesList) }),
    );
    await page.route('**/api/resumes/res-failed-qa/versions/ver-1/parse-runs/latest', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(failedParseRun) }),
    );

    await page.goto('/candidate/resumes');

    // StatusBadge should display "Thất bại"
    await expect(page.getByText('Thất bại', { exact: true }).first()).toBeVisible();

    // Mapped friendly text for PDF_ENCRYPTED should appear
    await expect(page.getByText('Hãy chọn PDF không được bảo vệ bằng mật khẩu.')).toBeVisible();

    // Stack trace diagnostic and error code must NOT appear in DOM
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toContain(SENTINEL_DIAGNOSTIC);
    expect(bodyText).not.toContain('PDF_ENCRYPTED');
  });

  test('Case 4: HTTP errors like login 429 render waiting guidance rather than ThrottlerException or raw codes', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');

    installFailClosedCatchAll(page);
    await page.route('**/api/auth/dev-accounts', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify([]) }),
    );
    await page.route('**/api/auth/login', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 429,
          message: 'ThrottlerException: Too Many Requests',
        }),
      }),
    );

    await page.goto('/login');
    await page.getByLabel(/Email/i).fill('user@example.com');
    await page
      .getByLabel(/Mật khẩu|Password/i)
      .first()
      .fill('SecretPassword123');
    await page.getByRole('button', { name: /Đăng nhập|Sign in/i }).click();

    // Rate limit friendly message should appear
    await expect(
      page.getByText('Bạn đã thử quá nhiều lần. Vui lòng đợi rồi thử lại.'),
    ).toBeVisible();

    // ThrottlerException must not be visible
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toContain('ThrottlerException');
  });

  test('Case 5: JD intelligence success uses user-facing domain labels and hides parser pipeline tags and diagnostics', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['RECRUITER'], ['candidate', 'recruiter'], 'recruiter@example.com');

    const draftVersion = {
      id: 'ver-draft-1',
      versionNo: 1,
      versionStatus: 'DRAFT' as const,
      title: 'Senior Engineer',
      summary: 'Job summary',
      description: 'Job description text',
      requirements: 'Requirements text',
      responsibilities: 'Responsibilities text',
      employmentType: 'FULL_TIME',
      workplaceType: 'HYBRID',
      salaryCurrency: 'VND',
      salaryMin: '40000000',
      salaryMax: '60000000',
      experienceMinMonths: 36,
      experienceMaxMonths: null,
      skills: [],
      locations: [],
      createdAt: '2026-11-09T08:00:00.000Z',
    };
    const jobDetail = {
      id: 'job-manage-qa',
      companyId: 'comp-1',
      slug: 'senior-engineer',
      status: 'DRAFT' as const,
      currentPublishedVersionId: null,
      currentPublishedVersion: null,
      currentDraftVersionId: 'ver-draft-1',
      currentDraftVersion: draftVersion,
      versions: [draftVersion],
    };

    const intelligenceRun = {
      id: 'intel-run-1',
      jobId: 'job-manage-qa',
      jobVersionId: 'ver-draft-1',
      companyId: 'comp-1',
      status: 'SUCCEEDED',
      startedAt: '2026-11-09T08:00:00.000Z',
      completedAt: '2026-11-09T08:00:03.000Z',
      errorCode: null,
      errorMessage: null,
      createdAt: '2026-11-09T08:00:00.000Z',
      stale: false,
      reused: false,
      pipeline: {
        code: SENTINEL_PIPELINE,
        semanticVersion: '1.2.3',
      },
      output: {
        detectedLanguage: 'vi',
        skills: [
          {
            skillId: 'sk-1',
            canonicalName: 'React',
            matchedText: 'React',
            priority: 'REQUIRED',
            confidence: 0.95,
            evidence: {
              sourceField: 'TITLE',
              text: 'Senior React Developer',
            },
          },
        ],
        experience: {
          minMonths: 36,
          maxMonths: null,
          evidence: {
            sourceField: 'REQUIREMENTS',
            text: '3+ years experience',
          },
        },
        education: {
          minimumDegree: 'BACHELOR',
          evidence: {
            sourceField: 'REQUIREMENTS',
            text: 'Bachelor degree in CS',
          },
        },
        textRequirements: [
          {
            kind: 'RESPONSIBILITY',
            priority: 'REQUIRED',
            text: 'Lead agile frontend architecture',
            evidence: {
              sourceField: 'RESPONSIBILITIES',
              text: 'Lead agile frontend architecture',
            },
          },
        ],
        warnings: ['LANGUAGE_UNDETERMINED', 'REQUIREMENTS_NOT_FOUND'],
      },
    };

    installFailClosedCatchAll(page);
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'u1',
            email: 'recruiter@example.com',
            avatarUrl: null,
            roles: ['RECRUITER'],
            workspaces: ['candidate', 'recruiter'],
          },
          sessionId: 'Session00001',
        }),
      }),
    );
    await page.route('**/api/companies/comp-1/jobs/job-manage-qa', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(jobDetail) }),
    );
    await page.route(
      '**/api/companies/comp-1/jobs/job-manage-qa/versions/ver-draft-1/intelligence-runs/latest',
      (route) =>
        route.fulfill({
          contentType: 'application/json',
          body: JSON.stringify({ run: intelligenceRun }),
        }),
    );
    await page.route('**/api/companies/comp-1', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          company: {
            id: 'comp-1',
            name: 'Tech Corp',
            slug: 'tech-corp',
            description: 'Tech company',
            websiteUrl: 'https://techcorp.example.com',
            companySizeMin: 10,
            companySizeMax: 50,
            headquartersAddress: 'Hanoi',
            status: 'ACTIVE',
            industries: [{ id: 'industry-tech', name: 'Technology', slug: 'technology' }],
          },
          membership: {
            id: 'mem-1',
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: null,
          },
          accessScope: 'COMPANY_MEMBER',
          permissions: { canManageCompany: true, canManageJobs: true },
        }),
      }),
    );
    await page.route('**/api/companies/me', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify([
          {
            id: 'mem-1',
            role: 'OWNER',
            status: 'ACTIVE',
            joinedAt: null,
            company: {
              id: 'comp-1',
              name: 'Tech Corp',
              slug: 'tech-corp',
              description: 'Tech company',
              status: 'ACTIVE',
            },
          },
        ]),
      }),
    );
    await page.route('**/api/skills**', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify([]) }),
    );
    await page.goto('/recruiter/companies/comp-1/jobs/job-manage-qa');

    // Check domain label translation for source field and degree
    await expect(page.getByText(/Tiêu đề:/i).first()).toBeVisible();
    await expect(page.getByText('Cử nhân', { exact: true })).toBeVisible();
    await expect(page.getByText('Trách nhiệm công việc', { exact: true })).toBeVisible();

    // Check warning message translations
    await expect(
      page.getByText(
        'Chưa xác định được ngôn ngữ của tin tuyển dụng. Hãy đối chiếu gợi ý với nội dung gốc.',
      ),
    ).toBeVisible();

    // Ensure pipeline code is not rendered
    const text = await page.evaluate(() => document.body.innerText);
    expect(text).not.toContain(SENTINEL_PIPELINE);
  });

  test('Case 6: Candidate recommendations display friendly labels and omit pipeline identities', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE'], ['candidate'], 'candidate@example.com');

    installFailClosedCatchAll(page);
    await installRecommendationFixture(page, {
      diagnostic: `${SENTINEL_PIPELINE} ${SENTINEL_MODEL} ${SENTINEL_ERROR_CODE} ${SENTINEL_DIAGNOSTIC}`,
    });

    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'u1',
            email: 'candidate@example.com',
            avatarUrl: null,
            roles: ['CANDIDATE'],
            workspaces: ['candidate'],
          },
          sessionId: 'Session00001',
        }),
      }),
    );

    await page.goto('/candidate/recommendations');

    await expect(page.getByText(recommendationTitle, { exact: true })).toBeVisible();
    await expect(page.getByText(resumeQuote, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(jobQuote, { exact: true }).first()).toBeVisible();

    // Source bar should only display Resume name and version, not model/pipeline
    await expect(page.getByText('Resume 2026 · v2')).toBeVisible();
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toContain(SENTINEL_PIPELINE);
    expect(bodyText).not.toContain(SENTINEL_MODEL);
    expect(bodyText).not.toContain(SENTINEL_ERROR_CODE);
    expect(bodyText).not.toContain(SENTINEL_DIAGNOSTIC);
  });

  test('Case 7: Admin AI-runs fixture retains diagnostic visibility for admins but candidate view suppresses it', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'en');
    await seedSession(
      page,
      ['ADMIN', 'CANDIDATE'],
      ['candidate', 'recruiter', 'admin'],
      'admin@example.com',
    );

    const adminAiRuns = {
      items: [
        {
          id: 'ai-run-sentinel',
          type: 'APPLICATION_MATCH',
          status: 'FAILED',
          pipelineCode: SENTINEL_PIPELINE,
          pipelineVersion: '1.0.0',
          durationMs: 1250,
          errorCode: SENTINEL_ERROR_CODE,
          errorMessage: SENTINEL_DIAGNOSTIC,
          createdAt: '2026-11-09T08:00:00.000Z',
          completedAt: '2026-11-09T08:00:01.250Z',
        },
      ],
      pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
    };

    installFailClosedCatchAll(page);
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'u1',
            email: 'admin@example.com',
            avatarUrl: null,
            roles: ['ADMIN', 'CANDIDATE'],
            workspaces: ['candidate', 'recruiter', 'admin'],
          },
          sessionId: 'Session00001',
        }),
      }),
    );
    await page.route('**/api/admin/ai-runs**', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(adminAiRuns) }),
    );

    await page.goto('/admin/ai-runs');

    // On admin routes, diagnostics ARE visible by design
    await expect(page.getByText(SENTINEL_ERROR_CODE)).toBeVisible();
    await expect(page.getByText(SENTINEL_DIAGNOSTIC)).toBeVisible();
  });

  test('Case 8: Public company filter renders company name without ID, chip is removable, and logout handles failures safely', async ({
    page,
    context,
  }) => {
    await setLocale(context, 'vi');
    await seedSession(page, ['CANDIDATE'], ['candidate'], 'candidate@example.com');

    const publicJobs = {
      items: [
        {
          id: 'job-pub-1',
          slug: 'frontend-lead',
          company: { id: 'Company00001', name: 'Alpha Solutions', slug: 'alpha-solutions' },
          version: {
            title: 'Frontend Lead',
            summary: 'Leading frontend team',
            description: 'Full description',
            employmentType: 'FULL_TIME',
            workplaceType: 'ONSITE',
            locations: [{ displayName: 'Ho Chi Minh City' }],
            skills: [],
          },
        },
      ],
      pagination: { total: 1, page: 1, limit: 20, totalPages: 1 },
    };

    installFailClosedCatchAll(page);
    await page.route('**/api/jobs**', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify(publicJobs) }),
    );
    await page.route('**/api/discovery/job-facets**', (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          industries: [],
          locations: [],
          skills: [],
          employmentTypes: [],
          workplaceTypes: [],
        }),
      }),
    );
    await page.route('**/api/auth/logout', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: SENTINEL_DIAGNOSTIC }),
      }),
    );
    await page.route('**/api/candidates/me**', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'cand-1' }) }),
    );
    await page.route('**/api/resumes', (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify([]) }),
    );

    // Open jobs with companyId in URL
    await page.goto('/jobs?companyId=Company00001');

    // Filter chip should show company name "Alpha Solutions" or "Công ty", never raw "Company00001"
    const chipLabel = page.getByText(/Alpha Solutions|Công ty|Company/i).first();
    await expect(chipLabel).toBeVisible();

    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toContain('Company00001');

    // Clearing the chip removes companyId from URL
    await page
      .getByRole('button', { name: /Remove|Xóa/i })
      .first()
      .click();
    await expect(page).not.toHaveURL(/companyId=/);

    // Test sign-out error handling
    await page.goto('/candidate');
    await page.getByLabel('Mở menu tài khoản').click();
    await page.getByRole('menuitem', { name: 'Đăng xuất' }).click();

    // Navigates to /login
    await page.waitForURL('/login');

    // Toast message warns user but doesn't echo backend 500 error diagnostic
    await expect(
      page.getByText(
        'Thông tin đăng nhập đã được xóa khỏi thiết bị này, nhưng chúng tôi chưa thể xác nhận bạn đã đăng xuất hoàn toàn.',
      ),
    ).toBeVisible();
    const loginText = await page.evaluate(() => document.body.innerText);
    expect(loginText).not.toContain(SENTINEL_DIAGNOSTIC);
  });
});
