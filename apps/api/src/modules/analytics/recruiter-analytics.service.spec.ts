import type { CompanyAccessService } from '../companies/company-access.service';
import { RecruiterAnalyticsService } from './recruiter-analytics.service';
import type { RecruiterAnalyticsRepository } from './recruiter-analytics.repository';

describe('RecruiterAnalyticsService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-13T06:25:00.000Z'));
  });

  afterEach(() => jest.useRealTimers());

  it('scopes analytics to the active company membership and calendar window', async () => {
    const requireActiveMembership = jest.fn(async () => ({
      company: { id: 7n, publicId: 'Company00001', name: 'HireSense Demo Co' },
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
      { requireActiveMembership } as unknown as CompanyAccessService,
      { getCompanyAnalytics } as unknown as RecruiterAnalyticsRepository,
    );

    const result = await service.getCompanyAnalytics(5n, 'Company00001', {
      days: 7,
      timezone: 'Asia/Bangkok',
    });

    expect(requireActiveMembership).toHaveBeenCalledWith(5n, 'Company00001');
    expect(getCompanyAnalytics).toHaveBeenCalledWith(
      7n,
      expect.objectContaining({
        days: 7,
        timezone: 'Asia/Bangkok',
        startAt: new Date('2026-09-06T17:00:00.000Z'),
        endAt: new Date('2026-09-13T06:25:00.000Z'),
      }),
      new Date('2026-09-13T06:25:00.000Z'),
      'matching-hybrid-v2',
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
  });

  it('does not query analytics when company membership is rejected', async () => {
    const requireActiveMembership = jest.fn(async () => {
      throw new Error('forbidden');
    });
    const getCompanyAnalytics = jest.fn();
    const service = new RecruiterAnalyticsService(
      { requireActiveMembership } as unknown as CompanyAccessService,
      { getCompanyAnalytics } as unknown as RecruiterAnalyticsRepository,
    );

    await expect(
      service.getCompanyAnalytics(5n, 'CompanyOther', {
        days: 30,
        timezone: 'UTC',
      }),
    ).rejects.toThrow('forbidden');
    expect(getCompanyAnalytics).not.toHaveBeenCalled();
  });
});
