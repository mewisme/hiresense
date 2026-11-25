import { Injectable } from '@nestjs/common';
import { MATCHING_HYBRID_PIPELINE_CODE } from '../matching/constants/matching.constants';
import { CompanyAccessService } from '../companies/company-access.service';
import type { CompanyActor } from '../companies/company-access.service';
import { resolveRecruiterAnalyticsWindow } from './analytics-window.util';
import type { RecruiterAnalyticsQueryDto } from './dto/recruiter-analytics-query.dto';
import { RecruiterAnalyticsRepository } from './recruiter-analytics.repository';

@Injectable()
export class RecruiterAnalyticsService {
  constructor(
    private readonly companyAccess: CompanyAccessService,
    private readonly repository: RecruiterAnalyticsRepository,
  ) {}

  async getCompanyAnalytics(
    actor: CompanyActor,
    companyId: string,
    query: RecruiterAnalyticsQueryDto,
  ) {
    const { company } = await this.companyAccess.requireCompanyAccess(
      actor,
      companyId,
    );
    const now = new Date();
    const window = resolveRecruiterAnalyticsWindow(
      now,
      query.days,
      query.timezone,
    );
    const data = await this.repository.getCompanyAnalytics(
      company.id,
      window,
      now,
      MATCHING_HYBRID_PIPELINE_CODE,
    );
    const score = data.scoreDistribution;
    return {
      generatedAt: now,
      company: {
        id: company.publicId,
        name: company.name,
      },
      window: {
        days: window.days,
        timezone: window.timezone,
        startAt: window.startAt,
        endAt: window.endAt,
        semantics: 'CALENDAR_DAYS_IN_TIMEZONE_THROUGH_NOW',
      },
      summary: data.summary,
      stages: data.stages,
      matchScores: {
        analyzedCount: score.analyzedCount,
        unscoredCount: score.unscoredCount,
        bands: [
          {
            code: 'LOW',
            minInclusive: 0,
            maxExclusive: 40,
            count: score.lowCount,
          },
          {
            code: 'MEDIUM',
            minInclusive: 40,
            maxExclusive: 60,
            count: score.mediumCount,
          },
          {
            code: 'HIGH',
            minInclusive: 60,
            maxExclusive: 80,
            count: score.highCount,
          },
          {
            code: 'VERY_HIGH',
            minInclusive: 80,
            maxExclusive: null,
            count: score.veryHighCount,
          },
        ],
      },
      commonMissingRequirements: data.missingRequirements,
      processingFailures: data.processingFailures,
      privacy: {
        aggregateOnly: true,
        candidateIdentityIncluded: false,
      },
      cache: {
        enabled: false,
        reason: 'DATABASE_AGGREGATES_ARE_CHEAP_AND_FRESHNESS_IS_ACTIONABLE',
      },
    };
  }
}
