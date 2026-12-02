import type { Readable } from 'node:stream';
import type { Prisma } from '../../generated/prisma/client';
import type {
  CandidateResumeProfileView,
  ResumeAnalysisPart,
  ResumeAnalysisStage,
  ResumeAnalysisState,
  ResumeProfileCorrection,
} from '@hiresense/types';
import {
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import { PdfDocumentService } from '../../infrastructure/ai/pdf-document.service';
import { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import {
  RunClaimLostError,
  RunHeartbeat,
} from '../../infrastructure/ai/run-heartbeat';
import { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import { QueuedWorkloadError } from '../../infrastructure/queue/queued-workload.error';
import { FileStorageService } from '../files/file-storage.service';
import { RESUME_MAX_FILE_SIZE_BYTES } from '../resumes/utils/resume-file.util';
import { ResumeParseProfilesRepository } from '../resume-profiles/repositories/resume-parse-profiles.repository';
import { ResumeProfileCorrectionsRepository } from '../resume-profiles/repositories/resume-profile-corrections.repository';
import {
  ResumeProfileReaderService,
  type ResumeProfileCorrectionDocument,
} from '../resume-profiles/resume-profile-reader.service';
import {
  ResumeProfileStorageService,
  type SavedResumeProfileObject,
} from '../resume-profiles/resume-profile-storage.service';
import { sanitizeResumeProfileCorrection } from '../resume-profiles/resume-profile-merge.util';
import { deriveResumeAnalysisState } from './utils/resume-analysis-state.util';
import {
  RESUME_PARSER_PIPELINE_CODE,
  RESUME_PARSER_PIPELINE_TYPE,
} from './constants/resume-parsing.constants';
import { ResumesRepository } from '../resumes/repositories/resumes.repository';
import { ResumeEducationsRepository } from './repositories/resume-educations.repository';
import { ResumeExperiencesRepository } from './repositories/resume-experiences.repository';
import {
  ResumeParseRunsRepository,
  type ClaimedResumeParseRun,
} from './repositories/resume-parse-runs.repository';
import {
  ResumeParsingSourceRepository,
  type LockedResumeParsingSource,
} from './repositories/resume-parsing-source.repository';
import { ResumeSkillsRepository } from './repositories/resume-skills.repository';
import {
  ResumeDocumentProcessor,
  type ResumeAnalysisPartCounts,
} from './extraction/resume-document-processor.service';
import { ResumeSkillExtractionService } from './resume-skill-extraction.service';

const ALL_ANALYSIS_PARTS: readonly ResumeAnalysisPart[] = [
  'STRUCTURE',
  'EXPERIENCE',
  'SKILLS',
  'PROFILE',
  'EXTRA',
];

@Injectable()
export class ResumeParsingService {
  private readonly logger = new Logger(ResumeParsingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pdfDocumentService: PdfDocumentService,
    private readonly resumeDocumentProcessor: ResumeDocumentProcessor,
    private readonly aiRunPolicyService: AiRunPolicyService,
    private readonly queue: AsyncJobQueueService,
    private readonly fileStorageService: FileStorageService,
    private readonly aiPipelineVersionsRepository: AiPipelineVersionsRepository,
    private readonly resumeParsingSourceRepository: ResumeParsingSourceRepository,
    private readonly resumeParseRunsRepository: ResumeParseRunsRepository,
    private readonly resumeSkillExtractionService: ResumeSkillExtractionService,
    private readonly resumeSkillsRepository: ResumeSkillsRepository,
    private readonly resumeExperiencesRepository: ResumeExperiencesRepository,
    private readonly resumeEducationsRepository: ResumeEducationsRepository,
    private readonly resumeProfileStorage: ResumeProfileStorageService,
    private readonly resumeParseProfilesRepository: ResumeParseProfilesRepository,
    private readonly resumeProfileCorrectionsRepository: ResumeProfileCorrectionsRepository,
    private readonly resumeProfileReader: ResumeProfileReaderService,
    private readonly realtime: DomainRealtimePublisher,
    private readonly resumesRepository: ResumesRepository,
  ) {}

  async parseForCandidate(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
    options: { force?: boolean } = {},
  ) {
    const prepared = await this.prepareRun(
      (tx) =>
        this.resumeParsingSourceRepository.lockCandidateOwnedAvailableResumeVersion(
          resumeId,
          resumeVersionId,
          candidateProfileId,
          tx,
        ),
      options.force ?? false,
    );
    await this.enqueuePrepared(prepared);

    const hydrated = await this.resumeParseRunsRepository.findByIdWithResult(
      prepared.parseRun.id,
    );
    if (!hydrated)
      throw new InternalServerErrorException('Resume parse run disappeared');
    return { parseRun: hydrated, reused: !prepared.shouldProcess };
  }

  async processQueuedRun(
    parseRunId: string,
    options: { finalAttempt?: boolean } = {},
  ): Promise<void> {
    const run =
      await this.resumeParseRunsRepository.findByPublicIdWithPipeline(
        parseRunId,
      );
    if (!run)
      throw new QueuedWorkloadError(
        'RESUME_PARSE_RUN_NOT_FOUND',
        'Resume parse run does not exist',
        false,
      );
    if (run.status === 'SUCCEEDED' || run.status === 'FAILED') return;
    // An owned run is recovered by the reconciler, never taken over here.
    if (run.status === 'PROCESSING') return;

    // New parser semantics must never run under an older pipeline identity.
    const activePipeline =
      await this.aiPipelineVersionsRepository.findActiveByCodeAndType(
        RESUME_PARSER_PIPELINE_CODE,
        RESUME_PARSER_PIPELINE_TYPE,
      );
    if (!activePipeline || activePipeline.id !== run.pipelineVersionId) {
      const failure = activePipeline
        ? {
            code: 'PARSER_PIPELINE_SUPERSEDED',
            message:
              'Analysis needs to be requested again after a processing update',
          }
        : {
            code: 'PARSER_PIPELINE_NOT_CONFIGURED',
            message: 'Processing configuration is unavailable',
          };
      const failedNow =
        await this.resumeParseRunsRepository.markFailedUnclaimed(run.id, {
          errorCode: failure.code,
          errorMessage: failure.message,
        });
      if (failedNow) await this.realtime.resumeParseChanged(run.publicId);
      throw new QueuedWorkloadError(failure.code, failure.message, false);
    }

    const source =
      await this.resumeParsingSourceRepository.findAvailableResumeVersionById(
        run.resumeVersionId,
      );
    if (!source) {
      const failure = {
        code: 'SOURCE_FILE_UNAVAILABLE',
        message: 'Resume source file is no longer available',
      };
      const failedNow =
        await this.resumeParseRunsRepository.markFailedUnclaimed(run.id, {
          errorCode: failure.code,
          errorMessage: failure.message,
        });
      if (failedNow) await this.realtime.resumeParseChanged(run.publicId);
      throw new QueuedWorkloadError(failure.code, failure.message, false);
    }

    await this.processRun(run.publicId, source, options.finalAttempt ?? false);
  }

  async getLatestForCandidate(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
  ) {
    const source =
      await this.resumeParsingSourceRepository.findCandidateOwnedResumeVersion(
        resumeId,
        resumeVersionId,
        candidateProfileId,
      );
    if (!source) throw new NotFoundException('Resume version not found');
    return this.resumeParseRunsRepository.findLatestByResumeVersionId(
      source.id,
    );
  }

  async getProfileForCandidate(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
  ): Promise<CandidateResumeProfileView> {
    const source = await this.requireOwnedVersion(
      resumeId,
      resumeVersionId,
      candidateProfileId,
    );
    const pointer =
      await this.resumeParseProfilesRepository.findLatestByResumeVersionId(
        source.id,
      );
    if (!pointer) return { status: 'UNAVAILABLE' };
    try {
      const resolved = await this.resumeProfileReader.read(pointer);
      return {
        status: 'READY',
        profileId: pointer.publicId,
        profile: resolved.profile,
        corrected: resolved.corrected,
      };
    } catch (error) {
      this.logger.error(
        `Resume profile ${pointer.publicId} could not be read: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { status: 'UNAVAILABLE' };
    }
  }

  async correctProfileForCandidate(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
    authorUserId: bigint,
    input: unknown,
  ): Promise<CandidateResumeProfileView> {
    const correction = sanitizeResumeProfileCorrection(input);
    const source = await this.requireOwnedVersion(
      resumeId,
      resumeVersionId,
      candidateProfileId,
    );
    const pointer =
      await this.resumeParseProfilesRepository.findLatestByResumeVersionId(
        source.id,
      );
    if (!pointer) throw new NotFoundException('Resume profile not found');

    let saved: SavedResumeProfileObject | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.resumeParseProfilesRepository.lockById(pointer.id, tx);
        const previous = await this.resumeProfileReader.read(pointer, {
          db: tx,
        });
        const merged: ResumeProfileCorrection = {
          ...(previous.correction ?? {}),
          ...correction,
        };
        const document: ResumeProfileCorrectionDocument = {
          schemaVersion: 'profile-1',
          ...merged,
        };
        saved = await this.resumeProfileStorage.save(
          'corrections',
          pointer.id,
          document,
          authorUserId,
        );
        await this.resumeProfileCorrectionsRepository.create(
          {
            profileId: pointer.id,
            fileObjectId: saved.fileObjectId,
            sha256: saved.sha256,
            sizeBytes: saved.sizeBytes,
            authorUserId,
          },
          tx,
        );
      });
    } catch (error) {
      const orphan = saved as SavedResumeProfileObject | null;
      if (orphan) await this.resumeProfileStorage.remove(orphan.fileObjectId);
      throw error;
    }

    return this.getProfileForCandidate(
      resumeId,
      resumeVersionId,
      candidateProfileId,
    );
  }

  private async requireOwnedVersion(
    resumeId: string,
    resumeVersionId: string,
    candidateProfileId: bigint,
  ) {
    const source =
      await this.resumeParsingSourceRepository.findCandidateOwnedResumeVersion(
        resumeId,
        resumeVersionId,
        candidateProfileId,
      );
    if (!source) throw new NotFoundException('Resume version not found');
    return source;
  }

  async getParseRun(parseRunId: string) {
    const parseRun =
      await this.resumeParseRunsRepository.findByPublicIdWithResult(parseRunId);
    if (!parseRun) throw new NotFoundException('Resume parse run not found');
    return parseRun;
  }

  getLatestSucceeded(resumeVersionId: bigint) {
    return this.resumeParseRunsRepository.findLatestSucceededByResumeVersionId(
      resumeVersionId,
    );
  }

  /**
   * Shared CV analysis state of a resume version (latest run of any pipeline).
   * Candidate and recruiter surfaces both read this. When the application's
   * pinned parse run is given, it also tells whether a newer analysis with a
   * stored profile exists that the application could adopt.
   */
  async getAnalysisState(
    resumeVersionId: bigint,
    pinnedParseRunId: bigint | null = null,
  ): Promise<ResumeAnalysisState> {
    const [[latest], [latestProfiled], pinned] = await Promise.all([
      this.resumeParseRunsRepository.findLatestSummariesByResumeVersionIds([
        resumeVersionId,
      ]),
      pinnedParseRunId !== null
        ? this.resumeParseRunsRepository.findLatestProfiledSucceededByResumeVersionIds(
            [resumeVersionId],
          )
        : Promise.resolve([]),
      pinnedParseRunId !== null
        ? this.resumeParseRunsRepository.findById(pinnedParseRunId)
        : Promise.resolve(null),
    ]);
    return deriveResumeAnalysisState(latest ?? null, {
      stale: latest ? this.aiRunPolicyService.isStale(latest) : false,
      pinnedRun: pinned,
      latestProfiledRun: latestProfiled ?? null,
    });
  }

  /**
   * Recruiter-initiated analysis of the CV an application was submitted with.
   * Reuses an in-flight run; a succeeded run is only redone when it produced no
   * stored profile. Callers must have verified access to the resume version.
   */
  async requestAnalysisForResumeVersion(
    resumeVersionId: bigint,
    pinnedParseRunId: bigint | null = null,
  ): Promise<ResumeAnalysisState> {
    const current = await this.getAnalysisState(
      resumeVersionId,
      pinnedParseRunId,
    );
    if (!current.canRetry) return current;
    const prepared = await this.prepareRun(
      (tx) =>
        this.resumeParsingSourceRepository.lockAvailableResumeVersionById(
          resumeVersionId,
          tx,
        ),
      current.status === 'SUCCEEDED',
    );
    await this.enqueuePrepared(prepared);
    return this.getAnalysisState(resumeVersionId, pinnedParseRunId);
  }

  private async enqueuePrepared(prepared: {
    parseRun: { publicId: string; status: string };
    shouldProcess: boolean;
  }) {
    if (!prepared.shouldProcess && prepared.parseRun.status !== 'PENDING')
      return;
    try {
      await this.queue.enqueueResumeParse(prepared.parseRun.publicId);
    } catch {
      throw new ServiceUnavailableException({
        code: 'QUEUE_UNAVAILABLE',
        message: 'Background processing queue is unavailable',
      });
    }
  }

  private async prepareRun(
    lockSource: (
      tx: Prisma.TransactionClient,
    ) => Promise<LockedResumeParsingSource | null>,
    force: boolean,
  ) {
    const prepared = await this.prisma.$transaction(async (tx) => {
      const source = await lockSource(tx);
      if (!source)
        throw new NotFoundException(
          'Resume version is not available for parsing',
        );

      const pipeline =
        await this.aiPipelineVersionsRepository.findActiveByCodeAndType(
          RESUME_PARSER_PIPELINE_CODE,
          RESUME_PARSER_PIPELINE_TYPE,
          tx,
        );

      if (!pipeline)
        throw new InternalServerErrorException(
          'Active resume parser pipeline is not configured',
        );

      const latest =
        await this.resumeParseRunsRepository.findLatestByResumeVersionAndPipeline(
          source.id,
          pipeline.id,
          tx,
        );
      const staleInFlight = latest
        ? this.aiRunPolicyService.isStale(latest)
        : false;

      let supersededStale = false;
      if (latest && staleInFlight) {
        const failure = this.aiRunPolicyService.staleFailure();
        // The UPDATE re-checks staleness, so a run that is alive is kept.
        supersededStale = await this.resumeParseRunsRepository.markStaleFailed(
          latest.id,
          this.aiRunPolicyService.staleCutoff(),
          { errorCode: failure.code, errorMessage: failure.message },
          tx,
        );
      }

      if (
        latest &&
        !supersededStale &&
        (['PENDING', 'PROCESSING'].includes(latest.status) ||
          (!force && latest.status === 'SUCCEEDED'))
      ) {
        return {
          parseRun: latest,
          source,
          pipeline,
          shouldProcess: false as const,
        };
      }

      const parseRun = await this.resumeParseRunsRepository.create(
        {
          resumeVersionId: source.id,
          pipelineVersionId: pipeline.id,
        },
        tx,
      );

      const hydrated =
        await this.resumeParseRunsRepository.findLatestByResumeVersionAndPipeline(
          source.id,
          pipeline.id,
          tx,
        );
      if (!hydrated || hydrated.id !== parseRun.id)
        throw new InternalServerErrorException(
          'Failed to initialize resume parse run',
        );

      return {
        parseRun: hydrated,
        source,
        pipeline,
        shouldProcess: true as const,
      };
    });
    // The PENDING run (and any stale run it superseded) is committed even if
    // the enqueue that follows fails, so clients should see it now.
    if (prepared.shouldProcess)
      await this.realtime.resumeParseChanged(prepared.parseRun.publicId);
    return prepared;
  }

  private async processRun(
    runPublicId: string,
    source: LockedResumeParsingSource,
    finalAttempt: boolean,
  ): Promise<void> {
    const claimed = await this.resumeParseRunsRepository.claim(runPublicId);
    if (!claimed) return;
    const { id: parseRunId, claimToken, startedAt } = claimed;
    const heartbeat = new RunHeartbeat(
      this.aiRunPolicyService.heartbeatIntervalMs(),
      () => this.resumeParseRunsRepository.heartbeat(parseRunId, claimToken),
      (error) =>
        this.logger.warn({
          event: 'resume_parse_heartbeat_failed',
          runPublicId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message:
            'Heartbeat write failed; ownership is re-verified by the next heartbeat and fenced final writes',
        }),
    );

    try {
      await this.realtime.resumeParseChanged(runPublicId);

      const stored = await this.fileStorageService.open(source.fileObjectId);
      const buffer = await this.readPdfStream(stored.stream);

      const textExtraction = await this.pdfDocumentService.extract({
        file: buffer,
        filename: source.originalFilename,
        contentType: source.mimeType,
      });
      heartbeat.assertOwned();
      await this.reportProgress(claimed, 'ANALYZING', 15);
      const dictionary =
        await this.resumeSkillExtractionService.prepareDictionary();
      let lastParts: ResumeAnalysisPart[] = [];
      let lastCounts: ResumeAnalysisPartCounts = {};
      const { intelligence, profile, suggestedName, inference } =
        await this.resumeDocumentProcessor.process(
          {
            text: textExtraction.text,
            referenceDate: startedAt.toISOString().slice(0, 10),
            skills: dictionary.skills,
            aliases: dictionary.aliases,
            pages: textExtraction.pages,
            links: textExtraction.links,
          },
          { file: buffer, pageCount: textExtraction.pageCount },
          undefined,
          (fraction, completedParts, counts) => {
            lastParts = completedParts;
            lastCounts = counts;
            if (heartbeat.lost) return;
            void this.reportProgress(
              claimed,
              'ANALYZING',
              15 + Math.round(fraction * 75),
              completedParts,
              counts,
            );
          },
        );
      heartbeat.assertOwned();
      const skills = this.resumeSkillExtractionService.resolveMatches(
        intelligence.skills,
        dictionary.canonicalById,
      );
      const warnings = [
        ...new Set([
          ...textExtraction.warnings,
          ...intelligence.warnings,
          ...(profile ? [] : ['PROFILE_NOT_STORED']),
        ]),
      ];

      await this.reportProgress(
        claimed,
        'SAVING',
        92,
        // Arrival order first; parts reported by no call (local path) follow.
        [
          ...lastParts,
          ...ALL_ANALYSIS_PARTS.filter((part) => !lastParts.includes(part)),
        ],
        lastCounts,
      );
      heartbeat.assertOwned();

      // Storage is non-fatal: matching depends on the relational rows only.
      let saved: SavedResumeProfileObject | null = null;
      if (profile) {
        try {
          saved = await this.resumeProfileStorage.save(
            'profiles',
            parseRunId,
            profile,
            stored.fileObject.uploadedByUserId,
          );
        } catch (error) {
          warnings.push('PROFILE_NOT_STORED');
          this.logger.error(
            `Resume profile for parse run ${parseRunId.toString()} was not stored: ${
              error instanceof Error ? error.message : 'unknown error'
            }`,
          );
        }
      }

      try {
        await this.prisma.$transaction(async (tx) => {
          // Child rows and pointers are written only while this worker owns
          // the run; the row lock excludes a concurrent recovery.
          if (
            !(await this.resumeParseRunsRepository.lockClaim(
              parseRunId,
              claimToken,
              tx,
            ))
          )
            throw new RunClaimLostError();
          await this.resumeSkillsRepository.createMany(
            parseRunId,
            skills.map((skill) => ({
              skillId: skill.skillId,
              confidence: skill.confidence,
              evidenceText: skill.evidenceText,
            })),
            tx,
          );

          await this.resumeExperiencesRepository.createMany(
            parseRunId,
            intelligence.experiences.map((experience) => ({
              companyName: experience.companyName,
              jobTitle: experience.jobTitle,
              startDate: this.toDateOnly(experience.startDate),
              endDate: this.toDateOnly(experience.endDate),
              isCurrent: experience.isCurrent,
              description: experience.description,
              experienceMonths: experience.experienceMonths,
              ordinal: experience.ordinal,
              confidence: experience.confidence,
              rawDateRange: experience.rawDateRange ?? null,
              startDatePrecision: experience.startDatePrecision ?? null,
              endDatePrecision: experience.endDatePrecision ?? null,
              employmentType: experience.employmentType ?? null,
            })),
            tx,
          );

          await this.resumeEducationsRepository.createMany(
            parseRunId,
            intelligence.educations.map((education) => ({
              institutionName: education.institutionName,
              degree: education.degree,
              fieldOfStudy: education.fieldOfStudy,
              startDate: this.toDateOnly(education.startDate),
              endDate: this.toDateOnly(education.endDate),
              description: education.description,
              ordinal: education.ordinal,
              confidence: education.confidence,
              rawDateRange: education.rawDateRange ?? null,
              startDatePrecision: education.startDatePrecision ?? null,
              endDatePrecision: education.endDatePrecision ?? null,
              degreeLevel: education.degreeLevel ?? null,
            })),
            tx,
          );

          if (profile && saved)
            await this.resumeParseProfilesRepository.create(
              {
                parseRunId,
                resumeVersionId: source.id,
                schemaVersion: profile.schemaVersion,
                profileFileObjectId: saved.fileObjectId,
                sha256: saved.sha256,
                sizeBytes: saved.sizeBytes,
              },
              tx,
            );

          const succeeded = await this.resumeParseRunsRepository.markSucceeded(
            parseRunId,
            claimToken,
            {
              rawText: textExtraction.text,
              rawOutput: {
                extraction: {
                  pageCount: textExtraction.pageCount,
                  textLength: textExtraction.textLength,
                },
                intelligence: intelligence as unknown as Prisma.InputJsonValue,
                suggestedName,
                // Internal execution metadata; never part of a product view.
                inference: {
                  llm: inference.llm,
                  ocr: textExtraction.ocrIdentity,
                } as unknown as Prisma.InputJsonValue,
              },
              detectedLanguage: intelligence.detectedLanguage,
              warnings,
            },
            tx,
          );

          if (!succeeded) throw new RunClaimLostError();

          await this.resumesRepository.applySuggestedNameForParseRun(
            parseRunId,
            suggestedName,
            tx,
          );
        });
      } catch (error) {
        if (saved) await this.resumeProfileStorage.remove(saved.fileObjectId);
        throw error;
      }
    } catch (error) {
      // A fenced-out worker never writes state; the reconciler owns recovery.
      if (error instanceof RunClaimLostError) return;
      const failure = this.resolveFailure(error);
      const input = { errorCode: failure.code, errorMessage: failure.message };
      const changed =
        failure.retryable && !finalAttempt
          ? await this.resumeParseRunsRepository.markRetryPending(
              parseRunId,
              claimToken,
              input,
            )
          : await this.resumeParseRunsRepository.markFailed(
              parseRunId,
              claimToken,
              input,
            );
      if (!changed) return;
      await this.realtime.resumeParseChanged(runPublicId);
      throw new QueuedWorkloadError(
        failure.code,
        failure.message,
        failure.retryable,
      );
    } finally {
      heartbeat.stop();
    }
    // Reached only when the outer try completed: the success transaction has
    // committed, so readers now see the parsed snapshot.
    await this.realtime.resumeParseChanged(runPublicId);
  }

  /** Best-effort: progress is cosmetic and must never fail a parse. */
  private async reportProgress(
    claimed: ClaimedResumeParseRun,
    stage: ResumeAnalysisStage,
    percent: number,
    parts: readonly ResumeAnalysisPart[] = [],
    counts: ResumeAnalysisPartCounts = {},
  ): Promise<void> {
    try {
      if (
        await this.resumeParseRunsRepository.markProgress(
          claimed.id,
          claimed.claimToken,
          stage,
          percent,
          parts,
          counts,
        )
      )
        await this.realtime.resumeParseChanged(claimed.publicId);
    } catch (error) {
      this.logger.warn(
        `Resume parse progress was not recorded: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  private async readPdfStream(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.length;

      if (totalBytes > RESUME_MAX_FILE_SIZE_BYTES) {
        throw new Error('Resume PDF exceeds maximum supported parsing size');
      }

      chunks.push(buffer);
    }

    if (totalBytes === 0) throw new Error('Resume PDF is empty');
    return Buffer.concat(chunks, totalBytes);
  }

  private toDateOnly(value: string | null): Date | null {
    return value ? new Date(`${value}T00:00:00.000Z`) : null;
  }

  private resolveFailure(error: unknown): {
    code: string;
    message: string;
    retryable: boolean;
  } {
    if (error instanceof AiClientError) {
      return {
        code: error.code.slice(0, 100),
        message: error.message.slice(0, 2000),
        retryable: [
          'AI_TIMEOUT',
          'AI_UNAVAILABLE',
          'OCR_RUNTIME_LOADING',
          'OCR_BUSY',
          'OCR_TIMEOUT',
          'PDF_BUSY',
          'PDF_WORKER_TIMEOUT',
          'PDF_WORKER_FAILED',
          'PDF_UNAVAILABLE',
        ].includes(error.code),
      };
    }

    if (error instanceof NotFoundException) {
      return {
        code: 'SOURCE_FILE_UNAVAILABLE',
        message: error.message.slice(0, 2000),
        retryable: false,
      };
    }

    const message =
      error instanceof Error ? error.message : 'Unknown resume parsing error';

    if (message === 'Resume PDF is empty')
      return { code: 'SOURCE_FILE_EMPTY', message, retryable: false };
    if (message === 'Resume PDF exceeds maximum supported parsing size')
      return { code: 'SOURCE_FILE_TOO_LARGE', message, retryable: false };

    return {
      code: 'RESUME_PARSING_FAILED',
      message: message.slice(0, 2000),
      retryable: true,
    };
  }
}
