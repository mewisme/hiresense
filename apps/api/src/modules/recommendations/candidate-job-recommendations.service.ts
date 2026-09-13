import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { EmbeddingPersistenceService } from '../../infrastructure/embeddings/embedding-persistence.service';
import { CandidatesService } from '../candidates/candidates.service';
import { IndustriesRepository } from '../companies/repositories/industries.repository';
import { toPublicJobResponse } from '../jobs/mappers/public-job-response.mapper';
import { JobVersionsRepository } from '../jobs/repositories/job-versions.repository';
import { JobsRepository } from '../jobs/repositories/jobs.repository';
import {
  MATCHING_HYBRID_PIPELINE_CODE,
  MATCHING_PIPELINE_TYPE,
} from '../matching/constants/matching.constants';
import { MatchingRepository } from '../matching/repositories/matching.repository';
import { BaselineEducationMatchingService } from '../matching/services/baseline-education-matching.service';
import { BaselineExperienceMatchingService } from '../matching/services/baseline-experience-matching.service';
import { BaselineOverallMatchingService } from '../matching/services/baseline-overall-matching.service';
import { BaselineSkillMatchingService } from '../matching/services/baseline-skill-matching.service';
import type { JobSkillRequirement } from '../matching/services/job-skill-requirements.service';
import { ResumeParseRunsRepository } from '../resume-parsing/repositories/resume-parse-runs.repository';
import { readResumeExperienceSummary } from '../resume-parsing/utils/resume-intelligence-output.util';
import { ResumeVersionsRepository } from '../resumes/repositories/resume-versions.repository';
import { ResumesRepository } from '../resumes/repositories/resumes.repository';
import type { CandidateJobRecommendationsQueryDto } from './dto/candidate-job-recommendations-query.dto';

const RECOMMENDATION_FORMULA_VERSION = 'candidate-job-recommendation-hybrid-v1';
const RECOMMENDATION_CANDIDATE_POOL_LIMIT = 200;

type RecommendationVersion = Awaited<
  ReturnType<JobVersionsRepository['findCandidateRecommendationVersions']>
>[number];
type RecommendationParseRun = NonNullable<
  Awaited<
    ReturnType<
      ResumeParseRunsRepository['findLatestSucceededByResumeVersionId']
    >
  >
>;

@Injectable()
export class CandidateJobRecommendationsService {
  constructor(
    private readonly candidatesService: CandidatesService,
    private readonly resumesRepository: ResumesRepository,
    private readonly resumeVersionsRepository: ResumeVersionsRepository,
    private readonly resumeParseRunsRepository: ResumeParseRunsRepository,
    private readonly jobsRepository: JobsRepository,
    private readonly jobVersionsRepository: JobVersionsRepository,
    private readonly industriesRepository: IndustriesRepository,
    private readonly matchingRepository: MatchingRepository,
    private readonly embeddingPersistence: EmbeddingPersistenceService,
    private readonly skillMatching: BaselineSkillMatchingService,
    private readonly experienceMatching: BaselineExperienceMatchingService,
    private readonly educationMatching: BaselineEducationMatchingService,
    private readonly overallMatching: BaselineOverallMatchingService,
  ) {}

  async list(userId: bigint, query: CandidateJobRecommendationsQueryDto) {
    const candidate = await this.candidatesService.getMyProfile(userId);
    const source = await this.resolveSource(
      candidate.id,
      query.resumeVersionId,
    );
    const [latestRun, parseRun] = await Promise.all([
      this.resumeParseRunsRepository.findLatestByResumeVersionId(
        source.version.id,
      ),
      this.resumeParseRunsRepository.findLatestSucceededByResumeVersionId(
        source.version.id,
      ),
    ]);
    if (!parseRun)
      throw new BadRequestException(
        'Recommendation resume has no successful parse result',
      );
    const staleWarnings = this.sourceWarnings(
      source,
      latestRun?.id ?? null,
      parseRun.id,
    );
    const publicJobs = await this.jobsRepository.findPublicPublished();
    const versionIds = publicJobs.flatMap((job) =>
      job.currentPublishedVersionId ? [job.currentPublishedVersionId] : [],
    );
    const now = new Date();
    const recommendationQuery = {
      candidateProfileId: candidate.id,
      employmentType: query.employmentType,
      workplaceType: query.workplaceType,
      location: query.location,
      industryId: query.industryId,
      now,
      take: RECOMMENDATION_CANDIDATE_POOL_LIMIT,
    };
    const [versions, eligibleTotal, industries, hybridPipeline] =
      await Promise.all([
        this.jobVersionsRepository.findCandidateRecommendationVersions(
          versionIds,
          recommendationQuery,
        ),
        this.jobVersionsRepository.countCandidateRecommendationVersions(
          versionIds,
          recommendationQuery,
        ),
        this.industriesRepository.findAllActive(),
        this.matchingRepository.findActivePipelineByCodeAndType(
          MATCHING_HYBRID_PIPELINE_CODE,
          MATCHING_PIPELINE_TYPE,
        ),
      ]);
    if (!hybridPipeline)
      throw new InternalServerErrorException(
        'Active hybrid matching pipeline is not configured',
      );

    const semantic = await this.calculateSemantic(parseRun, versions);
    const ranked = versions.map((version) =>
      this.scoreVersion(
        version,
        parseRun,
        hybridPipeline.config,
        semantic.scoreByVersionId,
        semantic.warning,
      ),
    );
    ranked.sort((left, right) => this.compareRecommendations(left, right));
    const rankedTotal = ranked.length;
    const start = (query.page - 1) * query.limit;
    const items = ranked
      .slice(start, start + query.limit)
      .map((item) => item.response);
    const poolTruncated = eligibleTotal > rankedTotal;

    return {
      generatedAt: new Date(),
      formulaVersion: RECOMMENDATION_FORMULA_VERSION,
      source: {
        resume: {
          id: source.resume.publicId,
          name: source.resume.name,
          isDefault: source.resume.isDefault,
        },
        resumeVersion: {
          id: source.version.publicId,
          versionNo: source.version.versionNo,
          isCurrent: source.resume.currentVersionId === source.version.id,
        },
        resumeParseRun: {
          id: parseRun.publicId,
          pipeline: {
            id: parseRun.pipelineVersion.publicId,
            code: parseRun.pipelineVersion.code,
            semanticVersion: parseRun.pipelineVersion.semanticVersion,
          },
        },
        hybridPipeline: {
          id: hybridPipeline.publicId,
          code: hybridPipeline.code,
          semanticVersion: hybridPipeline.semanticVersion,
        },
        embeddingProfile: semantic.profile,
        stale: staleWarnings.length > 0,
        staleWarnings,
      },
      filters: {
        employmentType: query.employmentType ?? null,
        workplaceType: query.workplaceType ?? null,
        location: query.location ?? null,
        industryId: query.industryId ?? null,
      },
      filterOptions: {
        industries: industries.map((industry) => ({
          id: industry.publicId,
          name: industry.name,
        })),
      },
      pool: {
        limit: RECOMMENDATION_CANDIDATE_POOL_LIMIT,
        eligibleTotal,
        rankedTotal,
        truncated: poolTruncated,
      },
      items,
      pagination: {
        page: query.page,
        limit: query.limit,
        total: rankedTotal,
        totalPages:
          rankedTotal === 0 ? 0 : Math.ceil(rankedTotal / query.limit),
      },
      warnings: [
        ...(poolTruncated ? ['CANDIDATE_POOL_TRUNCATED'] : []),
        ...(semantic.warning ? [semantic.warning] : []),
      ],
    };
  }

  private async resolveSource(
    candidateProfileId: bigint,
    resumeVersionId?: string,
  ) {
    if (resumeVersionId) {
      const version =
        await this.resumeVersionsRepository.findOwnedByPublicIdForCandidate(
          resumeVersionId,
          candidateProfileId,
        );
      if (!version) throw new NotFoundException('Resume version not found');
      return { resume: version.resume, version };
    }
    const resume =
      await this.resumesRepository.findDefaultActive(candidateProfileId);
    if (!resume)
      throw new BadRequestException(
        'Set a default resume before requesting job recommendations',
      );
    if (!resume.currentVersionId)
      throw new BadRequestException('Default resume has no current version');
    const version = await this.resumeVersionsRepository.findById(
      resume.currentVersionId,
    );
    if (!version || version.resumeId !== resume.id)
      throw new BadRequestException(
        'Default resume current version could not be resolved',
      );
    return { resume, version };
  }

  private sourceWarnings(
    source: Awaited<
      ReturnType<CandidateJobRecommendationsService['resolveSource']>
    >,
    latestRunId: bigint | null,
    succeededRunId: bigint,
  ) {
    const warnings: string[] = [];
    if (source.resume.currentVersionId !== source.version.id)
      warnings.push('RESUME_VERSION_NOT_CURRENT');
    if (latestRunId !== succeededRunId)
      warnings.push('RESUME_PARSE_NOT_LATEST');
    return warnings;
  }

  private async calculateSemantic(
    parseRun: RecommendationParseRun,
    versions: RecommendationVersion[],
  ) {
    const resumeText = this.resumeSemanticText(parseRun);
    if (!resumeText)
      return {
        scoreByVersionId: new Map<bigint, number>(),
        profile: null,
        warning: 'RESUME_SEMANTIC_CONTEXT_EMPTY' as const,
      };
    if (versions.length === 0)
      return {
        scoreByVersionId: new Map<bigint, number>(),
        profile: null,
        warning: null,
      };
    try {
      const profile = await this.embeddingPersistence.getProfile();
      const [queryRecord] = await this.embeddingPersistence.ensure(
        {
          sourceType: 'RESUME_PARSE_RUN',
          resumeParseRunId: parseRun.id,
          jobVersionId: null,
        },
        [
          {
            sourceKey: 'recommendation:resume-context',
            granularity: 'RECOMMENDATION_CONTEXT',
            text: resumeText,
          },
        ],
        'retrieval_query',
        profile,
      );
      if (!queryRecord)
        throw new InternalServerErrorException(
          'Recommendation query embedding could not be resolved',
        );
      const documentRecords = await this.embeddingPersistence.ensureMany(
        versions.map((version) => ({
          owner: {
            sourceType: 'JOB_VERSION' as const,
            resumeParseRunId: null,
            jobVersionId: version.id,
          },
          unit: {
            sourceKey: 'recommendation:job-context',
            granularity: 'RECOMMENDATION_CONTEXT',
            text: this.jobSemanticText(version),
          },
        })),
        'retrieval_document',
        profile,
      );
      const similarities =
        await this.embeddingPersistence.findCosineSimilaritiesForQuery(
          queryRecord.id,
          documentRecords.map((item) => item.id),
        );
      const versionIdByDocumentId = new Map(
        documentRecords.map(
          (record, index) => [record.id, versions[index]!.id] as const,
        ),
      );
      const scoreByVersionId = new Map<bigint, number>();
      for (const result of similarities) {
        const versionId = versionIdByDocumentId.get(result.documentId);
        if (!versionId) continue;
        scoreByVersionId.set(
          versionId,
          Math.round(Math.max(0, Math.min(1, result.similarity)) * 10000) / 100,
        );
      }
      return { scoreByVersionId, profile, warning: null };
    } catch (error) {
      if (
        error instanceof AiClientError &&
        (error.code === 'AI_UNAVAILABLE' || error.code === 'AI_TIMEOUT')
      )
        return {
          scoreByVersionId: new Map<bigint, number>(),
          profile: null,
          warning: 'SEMANTIC_UNAVAILABLE' as const,
        };
      throw error;
    }
  }

  private scoreVersion(
    version: RecommendationVersion,
    parseRun: RecommendationParseRun,
    hybridConfig: unknown,
    semanticScoreByVersionId: ReadonlyMap<bigint, number>,
    semanticWarning: string | null,
  ) {
    const requirements: JobSkillRequirement[] = version.skills.map((item) => ({
      jobVersionSkillId: item.id,
      skillId: item.skillId,
      name: item.skill.name,
      normalizedName: item.skill.normalizedName,
      importance: item.importance,
      isRequired: item.isRequired,
      weight: item.weight.toString(),
      minExperienceMonths: item.minExperienceMonths,
    }));
    const skill = this.skillMatching.score(
      requirements,
      parseRun.skills.map((item) => ({
        resumeSkillId: item.id,
        skillId: item.skillId,
        evidenceText: item.evidenceText,
      })),
    );
    const experience = this.experienceMatching.score(
      version.experienceMinMonths,
      version.experienceMaxMonths,
      parseRun.experiences,
      readResumeExperienceSummary(parseRun.rawOutput),
    );
    const education = this.educationMatching.score(
      version.educationMinDegree,
      parseRun.educations,
    );
    const semanticScore = semanticScoreByVersionId.get(version.id) ?? null;
    const overall = this.overallMatching.score(
      hybridConfig,
      [
        {
          code: 'SKILL_EXACT',
          score: requirements.length === 0 ? null : skill.score,
          status: requirements.length === 0 ? 'NOT_APPLICABLE' : 'SCORED',
        },
        {
          code: 'SKILL_SEMANTIC',
          score: semanticScore,
          status:
            semanticScore == null
              ? semanticWarning
                ? 'UNAVAILABLE'
                : 'UNKNOWN'
              : 'SCORED',
        },
        {
          code: 'EXPERIENCE',
          score: experience.score,
          status: experience.status,
        },
        { code: 'EDUCATION', score: education.score, status: education.status },
      ],
      RECOMMENDATION_FORMULA_VERSION,
    );
    const requiredById = new Map(
      requirements
        .filter((item) => item.isRequired)
        .map((item) => [item.jobVersionSkillId, item] as const),
    );
    const matchedRequiredSkills = skill.results.flatMap((result) => {
      const requirement = requiredById.get(result.jobVersionSkillId);
      return requirement && result.status === 'MATCHED'
        ? [{ name: requirement.name, evidence: result.evidenceText }]
        : [];
    });
    const missingRequiredSkills = skill.results.flatMap((result) => {
      const requirement = requiredById.get(result.jobVersionSkillId);
      return requirement && result.status === 'MISSING'
        ? [requirement.name]
        : [];
    });
    const warnings = [
      ...(requirements.length === 0 ? ['JOB_SKILLS_NOT_STRUCTURED'] : []),
      ...(experience.status === 'UNKNOWN' ? ['EXPERIENCE_UNKNOWN'] : []),
      ...(education.status === 'UNKNOWN' ? ['EDUCATION_UNKNOWN'] : []),
      ...(semanticWarning ? [semanticWarning] : []),
    ];
    const publicJob = toPublicJobResponse(version.job, version);
    const response = {
      ...publicJob,
      recommendation: {
        score: overall.score,
        status: overall.status,
        components: overall.components.map((component) => ({
          code: component.code,
          score: component.score,
          status: component.status,
          weight: component.effectiveWeight,
        })),
        explanation: {
          matchedRequiredSkills: matchedRequiredSkills.slice(0, 5),
          missingRequiredSkills: missingRequiredSkills.slice(0, 5),
          requiredSkillSummary: skill.required,
          experience: {
            status: experience.status,
            knownMonths: experience.knownExperienceMonths,
            requiredMinMonths: experience.requiredMinMonths,
          },
          education: {
            status: education.status,
            highestDegree: education.highestDegree,
            requiredMinDegree: education.requiredMinDegree,
          },
          semanticScore,
        },
        warnings,
        meaning:
          'Decision-support relevance score, not a guarantee of fit or employment outcome.',
      },
    };
    return {
      versionId: version.id,
      publishedAt: version.publishedAt?.getTime() ?? 0,
      score: overall.score,
      exactSkillScore: requirements.length === 0 ? null : skill.score,
      semanticScore,
      response,
    };
  }

  private compareRecommendations(
    left: ReturnType<CandidateJobRecommendationsService['scoreVersion']>,
    right: ReturnType<CandidateJobRecommendationsService['scoreVersion']>,
  ) {
    const score = (right.score ?? -1) - (left.score ?? -1);
    if (score !== 0) return score;
    const exact = (right.exactSkillScore ?? -1) - (left.exactSkillScore ?? -1);
    if (exact !== 0) return exact;
    const semantic = (right.semanticScore ?? -1) - (left.semanticScore ?? -1);
    if (semantic !== 0) return semantic;
    if (right.publishedAt !== left.publishedAt)
      return right.publishedAt - left.publishedAt;
    return left.versionId < right.versionId
      ? -1
      : left.versionId > right.versionId
        ? 1
        : 0;
  }

  private resumeSemanticText(parseRun: RecommendationParseRun) {
    return [
      ...parseRun.skills.map((item) =>
        [item.skill.name, item.evidenceText].filter(Boolean).join('. '),
      ),
      ...parseRun.experiences.flatMap((item) =>
        [item.jobTitle, item.description].filter(
          (value): value is string => !!value?.trim(),
        ),
      ),
      ...parseRun.educations.map((item) =>
        [item.degree, item.fieldOfStudy].filter(Boolean).join(' '),
      ),
    ]
      .map((item) => item.trim())
      .filter(Boolean)
      .join('\n')
      .slice(0, 12000);
  }

  private jobSemanticText(version: RecommendationVersion) {
    return [
      version.title,
      version.summary,
      version.description,
      version.responsibilities,
      version.requirements,
      version.skills.map((item) => item.skill.name).join(', '),
    ]
      .filter((value): value is string => !!value?.trim())
      .join('\n')
      .slice(0, 12000);
  }
}
