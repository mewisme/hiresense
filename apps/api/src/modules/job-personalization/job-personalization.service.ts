import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  JobPersonalizationMeta,
  JobPersonalizationPreferences,
  JobPersonalizationReason,
} from '@hiresense/types';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CandidateProfilesRepository } from '../candidates/repositories/candidate-profiles.repository';
import {
  assertValidJobSearchFilters,
  type JobSearchFiltersDto,
  type PagedJobSearchQueryDto,
} from '../jobs/dto/job-search-filters.dto';
import { JobVersionsRepository } from '../jobs/repositories/job-versions.repository';
import type { JobFacetsFilters } from '../jobs/repositories/public-jobs-sql';
import { SkillDictionaryService } from '../skills/skill-dictionary.service';
import { extractSkillDictionaryMatches } from '../skills/skill-dictionary-matcher';
import { HARD_SKILL_WHERE } from '../skills/skill-kind';
import { SkillsRepository } from '../skills/repositories/skills.repository';
import {
  activityWindowStart,
  normalizePlace,
  normalizeRolePhrases,
  selectReasons,
} from './job-personalization.policy';
import {
  JobPersonalizationRepository,
  inSequence,
  type DbClient,
  type InterestTargets,
  type PublicVersionWithJob,
} from './job-personalization.repository';

export interface PersonalizedJobsResult {
  items: Array<{
    job: PublicVersionWithJob['job'];
    version: PublicVersionWithJob;
    reasons: JobPersonalizationReason[];
  }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  personalization: JobPersonalizationMeta;
}

function toFilters(input: JobSearchFiltersDto): JobFacetsFilters {
  return {
    q: input.q,
    companyId: input.companyId,
    industryId: input.industryId,
    locationId: input.locationId,
    employmentType: input.employmentType,
    workplaceType: input.workplaceType,
    skillId: input.skillId,
    experienceMinMonths: input.experienceMinMonths,
    experienceMaxMonths: input.experienceMaxMonths,
    salaryCurrency: input.salaryCurrency,
    salaryMin: input.salaryMin,
  };
}

function isEmptyInterests(interests: InterestTargets): boolean {
  return interests.skills.size === 0 && interests.categories.size === 0;
}

@Injectable()
export class JobPersonalizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: JobPersonalizationRepository,
    private readonly profiles: CandidateProfilesRepository,
    private readonly jobVersions: JobVersionsRepository,
    private readonly dictionary: SkillDictionaryService,
    private readonly skills: SkillsRepository,
  ) {}

  async list(
    userId: bigint,
    query: PagedJobSearchQueryDto,
  ): Promise<PersonalizedJobsResult> {
    assertValidJobSearchFilters(query);
    const now = new Date();
    const filters = toFilters(query);
    const { page, limit } = query;
    const offset = (page - 1) * limit;

    return this.prisma.$transaction(
      async (tx) => {
        const profile = await this.profiles.findByUserId(userId, tx);
        const publicLatest = async (
          meta: JobPersonalizationMeta,
        ): Promise<PersonalizedJobsResult> => {
          const versionQuery = {
            ...filters,
            sort: 'latest' as const,
            now,
            skip: offset,
            take: limit,
          };
          const [versions, total] = await inSequence([
            this.jobVersions.findPublicCurrentVersions(versionQuery, tx),
            this.jobVersions.countPublicCurrentVersions(versionQuery, tx),
          ]);
          return {
            items: versions.map((version) => ({
              job: version.job,
              version,
              reasons: [],
            })),
            pagination: pagination(page, limit, total),
            personalization: meta,
          };
        };
        if (!profile)
          return publicLatest({
            status: 'NO_PROFILE',
            activityLearningEnabled: false,
            pendingCvCount: 0,
          });

        const cv = await this.repository.loadCvSignals(tx, profile.id);
        const skillIds = new Set(cv.skillIds);
        const profileText = [profile.headline, profile.summary]
          .filter((value): value is string => !!value?.trim())
          .join('\n');
        if (profileText) {
          const prepared = await this.dictionary.prepare(tx);
          for (const match of extractSkillDictionaryMatches(
            profileText,
            prepared.skills,
            prepared.aliases,
          )) {
            const skill = prepared.canonicalById.get(match.skillId);
            if (skill && skill.category?.code !== 'SOFT_SKILL')
              skillIds.add(skill.id);
          }
        }
        const rolePhrases = normalizeRolePhrases([
          profile.headline,
          ...cv.roleTitles,
        ]);
        const places = [
          ...new Set(
            [profile.city, profile.region]
              .map(normalizePlace)
              .filter((value): value is string => value !== null),
          ),
        ];
        const countryCode = profile.countryCode?.trim().toUpperCase() || null;
        const interests: InterestTargets = profile.jobActivityLearningEnabled
          ? await this.repository.loadInterestTargets(
              tx,
              profile.id,
              now,
              activityWindowStart(now, profile.jobActivityResetAt),
            )
          : { skills: new Map(), categories: new Map() };
        const experienceMonths = profile.experienceMonthsDeclared;

        const meta = (
          status: JobPersonalizationMeta['status'],
        ): JobPersonalizationMeta => ({
          status,
          activityLearningEnabled: profile.jobActivityLearningEnabled,
          pendingCvCount: cv.pendingCvCount,
        });
        const hasSignals =
          skillIds.size > 0 ||
          rolePhrases.length > 0 ||
          places.length > 0 ||
          experienceMonths !== null ||
          !isEmptyInterests(interests);
        if (!hasSignals) return publicLatest(meta('NO_SIGNALS'));

        const input = {
          now,
          filters,
          skillIds: [...skillIds],
          rolePhrases,
          places,
          countryCode,
          experienceMonths,
          interests,
          offset,
          limit,
        };
        const rows = await this.repository.rankPage(tx, input);
        const total = await this.repository.countEligible(tx, now, filters);
        const versions = await this.repository.hydrate(
          tx,
          rows.map((row) => row.versionId),
        );
        const rowByVersion = new Map(rows.map((row) => [row.versionId, row]));
        const noMatch = rows.length > 0 && rows[0].maxScore <= 0;
        return {
          items: versions.map((version) => ({
            job: version.job,
            version,
            reasons: selectReasons(rowByVersion.get(version.id)!),
          })),
          pagination: pagination(page, limit, total),
          personalization: meta(noMatch ? 'NO_SIGNALS' : 'APPLIED'),
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 20_000,
      },
    );
  }

  /**
   * Records normalized search interest (canonical skills/categories only).
   * The raw query is used in memory and never stored or logged.
   */
  async recordSearch(
    userId: bigint,
    input: JobSearchFiltersDto,
    receivedAt: Date = new Date(),
  ): Promise<void> {
    assertValidJobSearchFilters(input);
    if (!input.q && !input.skillId?.length && !input.industryId?.length) return;
    const profile = await this.profiles.findByUserId(userId);
    if (!profile) throw new NotFoundException('Candidate profile not found');
    if (!profile.jobActivityLearningEnabled) return;

    const skillIds = await this.resolveSearchSkills(input);
    if (input.industryId?.length) {
      const known = await this.repository.findIndustryIds(
        this.prisma,
        input.industryId,
      );
      if (input.industryId.some((id) => !known.has(id)))
        throw new BadRequestException('Unknown industryId');
    }
    const categoryIds = await this.repository.deriveSearchCategories(
      this.prisma,
      receivedAt,
      toFilters(input),
    );
    if (skillIds.length === 0 && categoryIds.length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      await this.repository.lockCandidate(tx, profile.id);
      const state = await this.repository.findActivityState(tx, profile.id);
      if (
        !state.jobActivityLearningEnabled ||
        (state.jobActivityResetAt && receivedAt <= state.jobActivityResetAt)
      )
        return;
      await this.repository.upsertSearchSignals(
        tx,
        profile.id,
        { skillIds, categoryIds },
        receivedAt,
      );
    });
  }

  async getPreferences(userId: bigint): Promise<JobPersonalizationPreferences> {
    const profile = await this.profiles.findByUserId(userId);
    if (!profile)
      return {
        available: false,
        activityLearningEnabled: false,
        historyResetAt: null,
      };
    return toPreferences(profile);
  }

  async setActivityLearning(
    userId: bigint,
    enabled: boolean,
  ): Promise<JobPersonalizationPreferences> {
    return this.prisma.$transaction(async (tx) => {
      const profile = await this.requireProfile(userId, tx);
      await this.repository.lockCandidate(tx, profile.id);
      const state = await this.repository.findActivityState(tx, profile.id);
      if (state.jobActivityLearningEnabled === enabled)
        return toPreferences(state);
      if (!enabled) await this.repository.deleteSearchSignals(tx, profile.id);
      const updated = await this.repository.setActivityState(tx, profile.id, {
        jobActivityLearningEnabled: enabled,
        jobActivityResetAt: new Date(),
      });
      return toPreferences(updated);
    });
  }

  async clearActivityHistory(userId: bigint): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const profile = await this.requireProfile(userId, tx);
      await this.repository.lockCandidate(tx, profile.id);
      await this.repository.deleteSearchSignals(tx, profile.id);
      await this.repository.setActivityState(tx, profile.id, {
        jobActivityResetAt: new Date(),
      });
    });
  }

  private async requireProfile(userId: bigint, db: DbClient) {
    const profile = await this.profiles.findByUserId(userId, db);
    if (!profile) throw new NotFoundException('Candidate profile not found');
    return profile;
  }

  /** Canonical, active, hard skill IDs from explicit filters and the query. */
  private async resolveSearchSkills(input: JobSearchFiltersDto) {
    const ids = new Set<bigint>();
    if (input.skillId?.length) {
      const resolved = await this.skills.resolveCanonicalByPublicIds(
        input.skillId,
      );
      for (const publicId of input.skillId) {
        const skill = resolved.get(publicId);
        if (!skill) throw new BadRequestException('Unknown skillId');
        ids.add(skill.id);
      }
    }
    if (input.q) {
      const prepared = await this.dictionary.prepare();
      for (const match of extractSkillDictionaryMatches(
        input.q,
        prepared.skills,
        prepared.aliases,
      )) {
        const skill = prepared.canonicalById.get(match.skillId);
        if (skill) ids.add(skill.id);
      }
    }
    if (ids.size === 0) return [];
    const rows = await this.prisma.skill.findMany({
      where: { id: { in: [...ids] }, isActive: true, ...HARD_SKILL_WHERE },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}

function toPreferences(state: {
  jobActivityLearningEnabled: boolean;
  jobActivityResetAt: Date | null;
}): JobPersonalizationPreferences {
  return {
    available: true,
    activityLearningEnabled: state.jobActivityLearningEnabled,
    historyResetAt: state.jobActivityResetAt?.toISOString() ?? null,
  };
}

function pagination(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}
