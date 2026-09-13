import { createHash } from 'node:crypto';
import type { JobIntelligenceV1Response } from '@hiresense/types';
import {
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { AiClientService } from '../../infrastructure/ai/ai-client.service';
import { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../infrastructure/queue/queued-workload.error';
import { SkillDictionaryService } from '../skills/skill-dictionary.service';
import {
  JOB_INTELLIGENCE_PIPELINE_CODE,
  JOB_INTELLIGENCE_PIPELINE_TYPE,
} from './constants/job-intelligence.constants';
import { JobCompanyMembershipsRepository } from './repositories/job-company-memberships.repository';
import { JobIntelligenceRunsRepository } from './repositories/job-intelligence-runs.repository';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';

const JOB_INTELLIGENCE_ROLES = new Set(['OWNER', 'ADMIN', 'RECRUITER']);

interface JobIntelligenceSourceSnapshot {
  title: string;
  summary: string | null;
  description: string;
  responsibilities: string | null;
  requirements: string | null;
}

@Injectable()
export class JobIntelligenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aiClientService: AiClientService,
    private readonly aiRunPolicyService: AiRunPolicyService,
    private readonly queue: AsyncJobQueueService,
    private readonly aiPipelineVersionsRepository: AiPipelineVersionsRepository,
    private readonly skillDictionaryService: SkillDictionaryService,
    private readonly jobsRepository: JobsRepository,
    private readonly jobVersionsRepository: JobVersionsRepository,
    private readonly membershipsRepository: JobCompanyMembershipsRepository,
    private readonly jobIntelligenceRunsRepository: JobIntelligenceRunsRepository,
  ) {}

  async analyze(
    companyId: string,
    jobId: string,
    jobVersionId: string,
    userId: bigint,
    options: { force?: boolean } = {},
  ) {
    const prepared = await this.prepareRun(
      companyId,
      jobId,
      jobVersionId,
      userId,
      options.force ?? false,
    );

    if (prepared.shouldProcess || prepared.run.status === 'PENDING') {
      try {
        await this.queue.enqueueJobIntelligence(prepared.run.publicId);
      } catch {
        throw new ServiceUnavailableException({
          code: 'QUEUE_UNAVAILABLE',
          message: 'Background processing queue is unavailable',
        });
      }
    }

    const run = await this.jobIntelligenceRunsRepository.findByIdWithPipeline(
      prepared.run.id,
    );
    if (!run)
      throw new InternalServerErrorException(
        'Job intelligence run disappeared',
      );
    return { run, reused: !prepared.shouldProcess };
  }

  async processQueuedRun(
    runId: string,
    options: { finalAttempt?: boolean } = {},
  ): Promise<void> {
    const run =
      await this.jobIntelligenceRunsRepository.findByPublicIdWithPipeline(
        runId,
      );
    if (!run)
      throw new QueuedWorkloadError(
        'JOB_INTELLIGENCE_RUN_NOT_FOUND',
        'Job intelligence run does not exist',
        false,
      );
    if (run.status === 'SUCCEEDED' || run.status === 'FAILED') return;
    if (run.status === 'PROCESSING')
      await this.jobIntelligenceRunsRepository.resetProcessingToPending(run.id);

    const source = await this.jobVersionsRepository.findById(run.jobVersionId);
    const snapshot = this.readSourceSnapshot(run.sourceSnapshot);
    if (!source || !snapshot)
      return this.failQueuedRun(
        run.id,
        'AI_INPUT_STALE',
        'Job intelligence source is no longer available',
      );
    const currentSource: JobIntelligenceSourceSnapshot = {
      title: source.title,
      summary: source.summary,
      description: source.description,
      responsibilities: source.responsibilities,
      requirements: source.requirements,
    };
    if (this.hashJson(currentSource) !== run.sourceHash)
      return this.failQueuedRun(
        run.id,
        'AI_INPUT_STALE',
        'Job intelligence source changed while queued',
      );

    const dictionary = await this.skillDictionaryService.prepare(
      run.pipelineVersion.config,
    );
    if (this.hashDictionary(dictionary) !== run.dictionaryHash)
      return this.failQueuedRun(
        run.id,
        'AI_INPUT_STALE',
        'Canonical skill dictionary changed while queued',
      );

    await this.processRun(
      run.id,
      snapshot,
      dictionary,
      options.finalAttempt ?? false,
    );
  }

  async latest(
    companyId: string,
    jobId: string,
    jobVersionId: string,
    userId: bigint,
  ) {
    const membership = await this.requireManageMembership(companyId, userId);
    const sourceVersion = await this.requireOwnedVersion(
      membership.company.id,
      jobId,
      jobVersionId,
    );
    const run =
      await this.jobIntelligenceRunsRepository.findLatestByJobVersionId(
        sourceVersion.id,
      );
    if (!run) return null;

    const identity = await this.prepareIdentity(sourceVersion);
    return {
      run,
      stale:
        run.pipelineVersionId !== identity.pipeline.id ||
        run.sourceHash !== identity.sourceHash ||
        run.dictionaryHash !== identity.dictionaryHash,
    };
  }

  private prepareRun(
    companyId: string,
    jobId: string,
    jobVersionId: string,
    userId: bigint,
    force: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const membership = await this.requireManageMembership(
        companyId,
        userId,
        tx,
      );
      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        membership.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        membership.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');

      const sourceVersion =
        await this.jobVersionsRepository.findByJobAndPublicId(
          job.id,
          jobVersionId,
          tx,
        );
      if (!sourceVersion) throw new NotFoundException('Job version not found');

      const identity = await this.prepareIdentity(sourceVersion, tx);
      const latest =
        await this.jobIntelligenceRunsRepository.findLatestByJobVersionAndPipeline(
          sourceVersion.id,
          identity.pipeline.id,
          tx,
        );
      const identityMatches =
        latest?.sourceHash === identity.sourceHash &&
        latest.dictionaryHash === identity.dictionaryHash;
      const staleInFlight = latest
        ? this.aiRunPolicyService.isStale(latest)
        : false;

      if (latest && staleInFlight) {
        const failure = this.aiRunPolicyService.staleFailure();
        await this.jobIntelligenceRunsRepository.markFailed(
          latest.id,
          { errorCode: failure.code, errorMessage: failure.message },
          tx,
        );
      }

      if (
        latest &&
        identityMatches &&
        !staleInFlight &&
        (['PENDING', 'PROCESSING'].includes(latest.status) ||
          (!force && latest.status === 'SUCCEEDED'))
      ) {
        return {
          run: latest,
          source: identity.source,
          dictionary: identity.dictionary,
          shouldProcess: false as const,
        };
      }

      const run = await this.jobIntelligenceRunsRepository.create(
        {
          jobVersionId: sourceVersion.id,
          pipelineVersionId: identity.pipeline.id,
          requestedByUserId: userId,
          sourceSnapshot: identity.source as unknown as Prisma.InputJsonValue,
          sourceHash: identity.sourceHash,
          dictionaryHash: identity.dictionaryHash,
        },
        tx,
      );

      return {
        run,
        source: identity.source,
        dictionary: identity.dictionary,
        shouldProcess: true as const,
      };
    });
  }

  private async prepareIdentity(
    sourceVersion: {
      title: string;
      summary: string | null;
      description: string;
      responsibilities: string | null;
      requirements: string | null;
    },
    db?: Prisma.TransactionClient,
  ) {
    const pipeline =
      await this.aiPipelineVersionsRepository.findActiveByCodeAndType(
        JOB_INTELLIGENCE_PIPELINE_CODE,
        JOB_INTELLIGENCE_PIPELINE_TYPE,
        db,
      );
    if (!pipeline)
      throw new InternalServerErrorException(
        'Active job intelligence pipeline is not configured',
      );

    const dictionary = await this.skillDictionaryService.prepare(
      pipeline.config,
      db,
    );
    const source: JobIntelligenceSourceSnapshot = {
      title: sourceVersion.title,
      summary: sourceVersion.summary,
      description: sourceVersion.description,
      responsibilities: sourceVersion.responsibilities,
      requirements: sourceVersion.requirements,
    };
    return {
      pipeline,
      dictionary,
      source,
      sourceHash: this.hashJson(source),
      dictionaryHash: this.hashDictionary(dictionary),
    };
  }

  private async processRun(
    runId: bigint,
    source: JobIntelligenceSourceSnapshot,
    dictionary: Awaited<ReturnType<SkillDictionaryService['prepare']>>,
    finalAttempt: boolean,
  ): Promise<void> {
    try {
      const processing =
        await this.jobIntelligenceRunsRepository.markProcessing(runId);
      if (!processing) return;

      const intelligence = await this.aiClientService.extractJobIntelligence({
        ...source,
        skills: dictionary.skills,
        aliases: dictionary.aliases,
      });
      this.validateSkillReferences(intelligence, dictionary.canonicalById);

      const succeeded = await this.jobIntelligenceRunsRepository.markSucceeded(
        runId,
        {
          rawOutput: intelligence as unknown as Prisma.InputJsonValue,
          detectedLanguage: intelligence.detectedLanguage,
          warnings: intelligence.warnings,
        },
      );
      if (!succeeded)
        throw new Error(
          'Job intelligence run could not enter SUCCEEDED status',
        );
    } catch (error) {
      const failure = this.resolveFailure(error);
      if (failure.retryable && !finalAttempt)
        await this.jobIntelligenceRunsRepository.markRetryPending(runId, {
          errorCode: failure.code,
          errorMessage: failure.message,
        });
      else
        await this.jobIntelligenceRunsRepository.markFailed(runId, {
          errorCode: failure.code,
          errorMessage: failure.message,
        });
      throw new QueuedWorkloadError(
        failure.code,
        failure.message,
        failure.retryable,
      );
    }
  }

  private validateSkillReferences(
    intelligence: JobIntelligenceV1Response,
    canonicalById: ReadonlyMap<string, unknown>,
  ): void {
    const unknown = intelligence.skills.find(
      (skill) => !canonicalById.has(skill.skillId),
    );
    if (unknown)
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        `AI service returned unknown canonical skill: ${unknown.skillId}`,
      );
  }

  private async requireOwnedVersion(
    companyId: bigint,
    jobId: string,
    jobVersionId: string,
  ) {
    const job = await this.jobsRepository.findActiveOwnedByPublicId(
      jobId,
      companyId,
    );
    if (!job) throw new NotFoundException('Job not found');
    const version = await this.jobVersionsRepository.findByJobAndPublicId(
      job.id,
      jobVersionId,
    );
    if (!version) throw new NotFoundException('Job version not found');
    return version;
  }

  private async requireManageMembership(
    companyId: string,
    userId: bigint,
    db?: Prisma.TransactionClient,
  ) {
    const membership =
      await this.membershipsRepository.findByCompanyPublicIdAndUser(
        companyId,
        userId,
        db,
      );
    if (
      !membership ||
      membership.status !== 'ACTIVE' ||
      !JOB_INTELLIGENCE_ROLES.has(membership.role)
    )
      throw new ForbiddenException(
        'You do not have permission to analyze jobs for this company',
      );
    return membership;
  }

  private resolveFailure(error: unknown): {
    code: string;
    message: string;
    retryable: boolean;
  } {
    if (error instanceof AiClientError)
      return {
        code: error.code.slice(0, 100),
        message: error.message.slice(0, 2000),
        retryable: ['AI_TIMEOUT', 'AI_UNAVAILABLE'].includes(error.code),
      };
    const message =
      error instanceof Error ? error.message : 'Unknown job intelligence error';
    return {
      code: 'JOB_INTELLIGENCE_FAILED',
      message: message.slice(0, 2000),
      retryable: true,
    };
  }

  private async failQueuedRun(
    runId: bigint,
    code: string,
    message: string,
  ): Promise<never> {
    await this.jobIntelligenceRunsRepository.markFailed(runId, {
      errorCode: code,
      errorMessage: message,
    });
    throw new QueuedWorkloadError(code, message, false);
  }

  private hashDictionary(
    dictionary: Awaited<ReturnType<SkillDictionaryService['prepare']>>,
  ): string {
    return this.hashJson({
      skills: [...dictionary.skills].sort((a, b) => a.id.localeCompare(b.id)),
      aliases: [...dictionary.aliases].sort((a, b) =>
        `${a.skillId}\u0000${a.alias}`.localeCompare(
          `${b.skillId}\u0000${b.alias}`,
        ),
      ),
    });
  }

  private readSourceSnapshot(
    value: unknown,
  ): JobIntelligenceSourceSnapshot | null {
    if (!this.isRecord(value)) return null;
    if (
      typeof value.title !== 'string' ||
      typeof value.description !== 'string' ||
      !this.isNullableString(value.summary) ||
      !this.isNullableString(value.responsibilities) ||
      !this.isNullableString(value.requirements)
    )
      return null;
    return {
      title: value.title,
      summary: value.summary,
      description: value.description,
      responsibilities: value.responsibilities,
      requirements: value.requirements,
    };
  }

  private isNullableString(value: unknown): value is string | null {
    return value === null || typeof value === 'string';
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private hashJson(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
  }
}
