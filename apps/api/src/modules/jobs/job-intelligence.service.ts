import { createHash } from 'node:crypto';
import type { JobIntelligenceV1Response } from '@hiresense/types';
import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import {
  RunClaimLostError,
  RunHeartbeat,
} from '../../infrastructure/ai/run-heartbeat';
import { joinLines } from '../../common/utils/lines';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { JobIntelligenceExtractorService } from './job-intelligence-extractor.service';
import { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../infrastructure/queue/queued-workload.error';
import { SkillDictionaryService } from '../skills/skill-dictionary.service';
import {
  JOB_INTELLIGENCE_PIPELINE_CODE,
  JOB_INTELLIGENCE_PIPELINE_TYPE,
} from './constants/job-intelligence.constants';
import { CompanyAccessService } from '../companies/company-access.service';
import type { CompanyActor } from '../companies/company-access.service';
import { JobIntelligenceRunsRepository } from './repositories/job-intelligence-runs.repository';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';

const JOB_INTELLIGENCE_ROLES = ['OWNER', 'ADMIN', 'RECRUITER'] as const;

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
    private readonly jobIntelligenceExtractor: JobIntelligenceExtractorService,
    private readonly aiRunPolicyService: AiRunPolicyService,
    private readonly queue: AsyncJobQueueService,
    private readonly aiPipelineVersionsRepository: AiPipelineVersionsRepository,
    private readonly skillDictionaryService: SkillDictionaryService,
    private readonly jobsRepository: JobsRepository,
    private readonly jobVersionsRepository: JobVersionsRepository,
    private readonly companyAccessService: CompanyAccessService,
    private readonly jobIntelligenceRunsRepository: JobIntelligenceRunsRepository,
    private readonly realtime: DomainRealtimePublisher,
  ) {}

  private readonly logger = new Logger(JobIntelligenceService.name);

  async analyze(
    companyId: string,
    jobId: string,
    jobVersionId: string,
    actor: CompanyActor,
    options: { force?: boolean } = {},
  ) {
    const prepared = await this.prepareRun(
      companyId,
      jobId,
      jobVersionId,
      actor,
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
    // An owned run is recovered by the reconciler, never taken over here.
    if (run.status === 'PROCESSING') return;

    // New parser semantics must never run under an older pipeline identity.
    const activePipeline =
      await this.aiPipelineVersionsRepository.findActiveByCodeAndType(
        JOB_INTELLIGENCE_PIPELINE_CODE,
        JOB_INTELLIGENCE_PIPELINE_TYPE,
      );
    if (!activePipeline)
      return this.failQueuedRun(
        run.id,
        run.publicId,
        'PARSER_PIPELINE_NOT_CONFIGURED',
        'Processing configuration is unavailable',
      );
    if (activePipeline.id !== run.pipelineVersionId)
      return this.failQueuedRun(
        run.id,
        run.publicId,
        'PARSER_PIPELINE_SUPERSEDED',
        'Analysis needs to be requested again after a processing update',
      );

    const source = await this.jobVersionsRepository.findById(run.jobVersionId);
    const snapshot = this.readSourceSnapshot(run.sourceSnapshot);
    if (!source || !snapshot)
      return this.failQueuedRun(
        run.id,
        run.publicId,
        'AI_INPUT_STALE',
        'Job intelligence source is no longer available',
      );
    const currentSource: JobIntelligenceSourceSnapshot = {
      title: source.title,
      summary: source.summary,
      description: source.description,
      responsibilities: source.responsibilities,
      requirements: joinLines(source.requirements),
    };
    if (this.hashJson(currentSource) !== run.sourceHash)
      return this.failQueuedRun(
        run.id,
        run.publicId,
        'AI_INPUT_STALE',
        'Job intelligence source changed while queued',
      );

    const dictionary = await this.skillDictionaryService.prepare();
    if (this.hashDictionary(dictionary) !== run.dictionaryHash)
      return this.failQueuedRun(
        run.id,
        run.publicId,
        'AI_INPUT_STALE',
        'Canonical skill dictionary changed while queued',
      );

    await this.processRun(
      run.publicId,
      snapshot,
      dictionary,
      options.finalAttempt ?? false,
    );
  }

  async latest(
    companyId: string,
    jobId: string,
    jobVersionId: string,
    actor: CompanyActor,
  ) {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      JOB_INTELLIGENCE_ROLES,
    );
    const sourceVersion = await this.requireOwnedVersion(
      access.company.id,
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

  private async prepareRun(
    companyId: string,
    jobId: string,
    jobVersionId: string,
    actor: CompanyActor,
    force: boolean,
  ) {
    const prepared = await this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_INTELLIGENCE_ROLES,
        tx,
      );
      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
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
      let supersededStale = false;
      if (latest && staleInFlight) {
        const failure = this.aiRunPolicyService.staleFailure();
        // The UPDATE re-checks staleness, so a run that is alive is kept.
        supersededStale =
          await this.jobIntelligenceRunsRepository.markStaleFailed(
            latest.id,
            this.aiRunPolicyService.staleCutoff(),
            { errorCode: failure.code, errorMessage: failure.message },
            tx,
          );
      }

      if (
        latest &&
        identityMatches &&
        !supersededStale &&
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
          requestedByUserId: actor.id,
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
    // The PENDING run (and any stale run it superseded) is committed even if
    // the enqueue that follows fails.
    if (prepared.shouldProcess)
      await this.realtime.jobIntelligenceChanged(prepared.run.publicId);
    return prepared;
  }

  private async prepareIdentity(
    sourceVersion: {
      title: string;
      summary: string | null;
      description: string;
      responsibilities: string | null;
      requirements: readonly string[];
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

    const dictionary = await this.skillDictionaryService.prepare(db);
    const source: JobIntelligenceSourceSnapshot = {
      title: sourceVersion.title,
      summary: sourceVersion.summary,
      description: sourceVersion.description,
      responsibilities: sourceVersion.responsibilities,
      requirements: joinLines(sourceVersion.requirements),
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
    runPublicId: string,
    source: JobIntelligenceSourceSnapshot,
    dictionary: Awaited<ReturnType<SkillDictionaryService['prepare']>>,
    finalAttempt: boolean,
  ): Promise<void> {
    const claimed = await this.jobIntelligenceRunsRepository.claim(runPublicId);
    if (!claimed) return;
    const { id: runId, claimToken } = claimed;
    const heartbeat = new RunHeartbeat(
      this.aiRunPolicyService.heartbeatIntervalMs(),
      () => this.jobIntelligenceRunsRepository.heartbeat(runId, claimToken),
      (error) =>
        this.logger.warn({
          event: 'job_intelligence_heartbeat_failed',
          runPublicId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Heartbeat write failed; ownership is re-verified by the next heartbeat and fenced final writes',
        }),
    );
    try {
      await this.realtime.jobIntelligenceChanged(runPublicId);
      heartbeat.assertOwned();

      const intelligence = this.jobIntelligenceExtractor.extract({
        ...source,
        skills: dictionary.skills,
        aliases: dictionary.aliases,
      });
      this.validateSkillReferences(intelligence, dictionary.canonicalById);
      heartbeat.assertOwned();

      const succeeded = await this.jobIntelligenceRunsRepository.markSucceeded(
        runId,
        claimToken,
        {
          rawOutput: intelligence as unknown as Prisma.InputJsonValue,
          detectedLanguage: intelligence.detectedLanguage,
          warnings: intelligence.warnings,
        },
      );
      if (!succeeded) throw new RunClaimLostError();
    } catch (error) {
      // A fenced-out worker never writes state; the reconciler owns recovery.
      if (error instanceof RunClaimLostError) return;
      const failure = this.resolveFailure(error);
      const input = { errorCode: failure.code, errorMessage: failure.message };
      const changed =
        failure.retryable && !finalAttempt
          ? await this.jobIntelligenceRunsRepository.markRetryPending(
              runId,
              claimToken,
              input,
            )
          : await this.jobIntelligenceRunsRepository.markFailed(
              runId,
              claimToken,
              input,
            );
      if (!changed) return;
      await this.realtime.jobIntelligenceChanged(runPublicId);
      throw new QueuedWorkloadError(
        failure.code,
        failure.message,
        failure.retryable,
      );
    } finally {
      heartbeat.stop();
    }
    // Reached only after markSucceeded committed.
    await this.realtime.jobIntelligenceChanged(runPublicId);
  }

  private validateSkillReferences(
    intelligence: JobIntelligenceV1Response,
    canonicalById: ReadonlyMap<string, unknown>,
  ): void {
    const unknown = [...intelligence.skills, ...intelligence.softSkills].find(
      (skill) => !canonicalById.has(skill.skillId),
    );
    if (unknown)
      throw new AiClientError(
        'AI_INVALID_RESPONSE',
        `Job intelligence extractor returned unknown canonical skill: ${unknown.skillId}`,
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
    runPublicId: string,
    code: string,
    message: string,
  ): Promise<never> {
    const failed = await this.jobIntelligenceRunsRepository.markFailedUnclaimed(
      runId,
      {
        errorCode: code,
        errorMessage: message,
      },
    );
    if (failed) await this.realtime.jobIntelligenceChanged(runPublicId);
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
