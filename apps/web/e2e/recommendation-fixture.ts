import type { Page } from '@playwright/test';
import type {
  CandidateRecommendationRunView,
  CandidateRecommendationItemsResponse,
} from '@hiresense/types';
import type { PublicJobListItem } from '../src/features/public/types';

export const recommendationTitle = 'Platform Engineer';
export const resumeQuote = 'Built and operated TypeScript platform services.';
export const jobQuote = 'Build and operate TypeScript platform services.';

/** Deterministic public API boundary; never creates database jobs or resumes. */
export async function installRecommendationFixture(
  page: Page,
  options: { diagnostic?: string } = {},
) {
  const coverage = {
    eligibleTotal: 1,
    indexedTotal: 1,
    retrievedTotal: 1,
    assessedTotal: 1,
    assessmentFailedTotal: 0,
    rankedTotal: 1,
    truncated: false,
  };
  const source = {
    resume: { id: 'r1', name: 'Resume 2026', isDefault: true },
    resumeVersion: { id: 'rv1', versionNo: 2, isCurrent: true },
    staleWarnings: [],
  };
  const baseRun: CandidateRecommendationRunView = {
    id: 'rec-run-1',
    status: 'SUCCEEDED',
    phase: 'COMPLETE',
    completion: 'COMPLETE',
    source,
    filters: { employmentType: null, workplaceType: null, locationId: null, industryId: [] },
    filterOptions: { industries: [] },
    coverage,
    stale: false,
    staleReasons: [],
    createdAt: '2026-11-09T08:00:00.000Z',
    startedAt: '2026-11-09T08:00:00.000Z',
    completedAt: '2026-11-09T08:00:01.000Z',
    error: null,
    warnings: [],
  };
  const citations = [
    { source: 'RESUME' as const, quote: resumeQuote },
    { source: 'JOB' as const, quote: jobQuote },
  ];
  const item: CandidateRecommendationItemsResponse<PublicJobListItem>['items'][number] = {
    id: 'job-rec-1',
    slug: 'platform-engineer',
    status: 'PUBLISHED',
    firstPublishedAt: baseRun.createdAt,
    company: {
      id: 'comp-1',
      name: 'OpenCorp',
      slug: 'opencorp',
      description: null,
      websiteUrl: null,
      headquartersAddress: null,
      logoUrl: null,
    },
    version: {
      id: 'jv1',
      versionNo: 1,
      title: recommendationTitle,
      summary: 'Platform engineering',
      description: jobQuote,
      responsibilities: jobQuote,
      requirements: [],
      benefits: [],
      softSkills: [],
      employmentType: 'FULL_TIME',
      workplaceType: 'REMOTE',
      experienceMinMonths: null,
      experienceMaxMonths: null,
      educationMinDegree: null,
      salaryMin: null,
      salaryMax: null,
      salaryCurrency: null,
      applicationDeadline: null,
      publishedAt: baseRun.createdAt,
      locations: [],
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
      skills: [],
    },
    recommendation: {
      state: 'ASSESSED',
      relevance: 'DIRECT_RELEVANCE',
      explanation: {
        role: { status: 'DIRECT', citations },
        responsibilities: { status: 'DIRECT', citations },
        domain: { status: 'UNKNOWN', citations: [] },
        requirements: [],
      },
      warnings: [],
    },
  };
  let run = baseRun;
  await page.route('**/api/public/locations/tree', (route) =>
    route.fulfill({
      json: {
        items: [{ id: 'loc-hanoi-0001', name: 'Hà Nội', countryCode: 'VN', children: [] }],
      },
    }),
  );
  await page.route('**/api/resumes', (route) =>
    route.fulfill({
      json: [
        {
          id: 'r1',
          name: 'Resume 2026',
          isDefault: true,
          currentVersionId: 'rv1',
          currentVersion: {
            id: 'rv1',
            versionNo: 2,
            createdAt: baseRun.createdAt,
            parseStatus: 'SUCCEEDED',
          },
          createdAt: baseRun.createdAt,
          updatedAt: baseRun.createdAt,
        },
      ],
    }),
  );
  await page.route('**/api/candidates/me/job-recommendations/runs**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'POST' && url.pathname.endsWith('/runs')) {
      const filters = request.postDataJSON() as { locationId?: string };
      const empty = Boolean(filters.locationId);
      run = {
        ...baseRun,
        id: empty ? 'rec-run-empty' : baseRun.id,
        filters: { ...baseRun.filters, locationId: filters.locationId ?? null },
        coverage: empty
          ? {
              ...coverage,
              eligibleTotal: 0,
              indexedTotal: 0,
              retrievedTotal: 0,
              assessedTotal: 0,
              rankedTotal: 0,
            }
          : coverage,
      };
      await route.fulfill({
        status: 201,
        json: {
          run: { ...run, ...(options.diagnostic ? { diagnostics: options.diagnostic } : {}) },
          reused: false,
        },
      });
      return;
    }
    if (request.method() === 'GET' && url.pathname.endsWith('/items')) {
      const items = run.coverage.rankedTotal ? [item] : [];
      const response: CandidateRecommendationItemsResponse<PublicJobListItem> = {
        runId: run.id,
        status: run.status,
        mode: 'ASSESSED',
        items,
        pagination: {
          page: Number(url.searchParams.get('page') ?? 1),
          limit: 20,
          total: items.length,
          totalPages: items.length,
        },
        coverage: run.coverage,
        warnings: [],
      };
      await route.fulfill({ json: response });
      return;
    }
    if (request.method() === 'GET') {
      await route.fulfill({
        json: { ...run, ...(options.diagnostic ? { diagnostics: options.diagnostic } : {}) },
      });
      return;
    }
    await route.fulfill({ status: 405, json: {} });
  });
}
