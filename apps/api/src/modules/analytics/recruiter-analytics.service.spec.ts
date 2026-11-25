import type {
  CompanyAccessService,
  CompanyActor,
} from '../companies/company-access.service';
import { RecruiterAnalyticsService } from './recruiter-analytics.service';
import type { RecruiterAnalyticsRepository } from './recruiter-analytics.repository';

const RECRUITER_ACTOR: CompanyActor = { id: 5n, roles: ['RECRUITER'] };
const ADMIN_ACTOR: CompanyActor = { id: 6n, roles: ['ADMIN'] };

describe('RecruiterAnalyticsService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-13T06:25:00.000Z'));
  });

  afterEach(() => jest.useRealTimers());

  it.each([
    {
      actor: RECRUITER_ACTOR,
      membership: { role: 'RECRUITER' },
      scope: 'COMPANY_MEMBER',
    },
    { actor: ADMIN_ACTOR, membership: null, scope: 'SYSTEM_ADMIN' },
    {
      actor: ADMIN_ACTOR,
      membership: { role: 'REVIEWER' },
      scope: 'SYSTEM_ADMIN',
    },
  ])(
    'scopes analytics to the authorized company and calendar window for $scope ($membership)',
    async ({ actor, membership, scope }) => {
      const requireCompanyAccess = jest.fn(async () => ({
        company: {
          id: 7n,
          publicId: 'Company00001',
          name: 'HireSense Demo Co',
        },
        membership,
        scope,
      }));
      const getCompanyAnalytics = jest.fn(async () => ({
        summary: {
          activeJobs: 3,
          expiringSoonJobs: 1,
          applicationsReceived: 12,
          hiresCompleted: 2,
          medianTimeToHireHours: 96,
        },
        stages: [],
        scoreDistribution: {
          analyzedCount: 8,
          unscoredCount: 4,
          lowCount: 1,
          mediumCount: 2,
          highCount: 3,
          veryHighCount: 2,
        },
        missingRequirements: [],
        processingFailures: [],
      }));
      const service = new RecruiterAnalyticsService(
        { requireCompanyAccess } as unknown as CompanyAccessService,
        { getCompanyAnalytics } as unknown as RecruiterAnalyticsRepository,
      );

      const result = await service.getCompanyAnalytics(actor, 'Company00001', {
        days: 7,
        timezone: 'Asia/Bangkok',
      });

      expect(requireCompanyAccess).toHaveBeenCalledWith(actor, 'Company00001');
      expect(getCompanyAnalytics).toHaveBeenCalledWith(
        7n,
        expect.objectContaining({
          days: 7,
          timezone: 'Asia/Bangkok',
          startAt: new Date('2026-09-06T17:00:00.000Z'),
          endAt: new Date('2026-09-13T06:25:00.000Z'),
        }),
        new Date('2026-09-13T06:25:00.000Z'),
        'matching-hybrid-v3',
      );
      expect(result).toMatchObject({
        company: { id: 'Company00001', name: 'HireSense Demo Co' },
        window: { days: 7, timezone: 'Asia/Bangkok' },
        matchScores: {
          analyzedCount: 8,
          unscoredCount: 4,
          bands: [
            { code: 'LOW', count: 1 },
            { code: 'MEDIUM', count: 2 },
            { code: 'HIGH', count: 3 },
            { code: 'VERY_HIGH', count: 2 },
          ],
        },
        privacy: { aggregateOnly: true, candidateIdentityIncluded: false },
        cache: { enabled: false },
      });
    },
  );

  it('does not query analytics when company membership is rejected', async () => {
    const requireCompanyAccess = jest.fn(async () => {
      throw new Error('forbidden');
    });
    const getCompanyAnalytics = jest.fn();
    const service = new RecruiterAnalyticsService(
      { requireCompanyAccess } as unknown as CompanyAccessService,
      { getCompanyAnalytics } as unknown as RecruiterAnalyticsRepository,
    );

    await expect(
      service.getCompanyAnalytics(RECRUITER_ACTOR, 'CompanyOther', {
        days: 30,
        timezone: 'UTC',
      }),
    ).rejects.toThrow('forbidden');
    expect(getCompanyAnalytics).not.toHaveBeenCalled();
  });
});
