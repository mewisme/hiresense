import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import type { PdfDocumentService } from '../../infrastructure/ai/pdf-document.service';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import type { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import type { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import type { FileStorageService } from '../files/file-storage.service';
import type { ResumesRepository } from '../resumes/repositories/resumes.repository';
import type { ResumeEducationsRepository } from './repositories/resume-educations.repository';
import type { ResumeExperiencesRepository } from './repositories/resume-experiences.repository';
import type { ResumeParseRunsRepository } from './repositories/resume-parse-runs.repository';
import type { ResumeParsingSourceRepository } from './repositories/resume-parsing-source.repository';
import type { ResumeDocumentProcessor } from './extraction/resume-document-processor.service';
import type { ResumeSkillsRepository } from './repositories/resume-skills.repository';
import type { ResumeParseProfilesRepository } from '../resume-profiles/repositories/resume-parse-profiles.repository';
import type { ResumeProfileCorrectionsRepository } from '../resume-profiles/repositories/resume-profile-corrections.repository';
import type { ResumeProfileReaderService } from '../resume-profiles/resume-profile-reader.service';
import type { ResumeProfileStorageService } from '../resume-profiles/resume-profile-storage.service';
import { ResumeParsingService } from './resume-parsing.service';
import type { ResumeSkillExtractionService } from './resume-skill-extraction.service';

const source = {
  id: 1n,
  resumeId: 2n,
  versionNo: 1,
  fileObjectId: 3n,
  originalFilename: 'cv.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 3n,
};
const pipeline = {
  id: 4n,
  publicId: 'Pipeline0001',
  config: {},
};
const intelligenceResponse = {
  version: '2',
  detectedLanguage: 'en',
  sections: [],
  skills: [],
  experiences: [],
  educations: [],
  experienceSummary: { summedMonths: 0, uniqueMonths: 0 },
  warnings: [],
};
const profile = { schemaVersion: 'profile-1' };
const savedProfile = {
  fileObjectId: 31n,
  sha256: 'a'.repeat(64),
  sizeBytes: 120n,
};
const resumeId = 'Resume000001';
const resumeVersionId = 'Version000001';
const candidateProfileId = 6n;
const CLAIM_TOKEN = '11111111-1111-4111-8111-111111111111';
const STALE_CUTOFF = new Date('2026-01-01T00:00:00.000Z');

function createService(
  latest: {
    id: bigint;
    publicId: string;
    status: string;
  },
  options: { heartbeatMs?: number } = {},
) {
  const transaction = jest.fn(async (callback: (tx: object) => unknown) =>
    callback({}),
  );
  const findLatestByResumeVersionAndPipeline = jest.fn();
  const create = jest.fn();
  const findByIdWithResult = jest.fn();
  const findByPublicIdWithPipeline = jest.fn(async () => ({
    ...latest,
    resumeVersionId: source.id,
    pipelineVersionId: pipeline.id,
    pipelineVersion: pipeline,
  }));
  const claim = jest.fn();
  const heartbeat = jest.fn();
  const lockClaim = jest.fn();
  const markProgress = jest.fn();
  const markSucceeded = jest.fn();
  const markFailed = jest.fn();
  const markFailedUnclaimed = jest.fn();
  const markStaleFailed = jest.fn();
  const markRetryPending = jest.fn();
  const findLatestSummariesByResumeVersionIds = jest.fn<
    () => Promise<unknown[]>
  >(async () => []);
  const findLatestProfiledSucceededByResumeVersionIds = jest.fn<
    () => Promise<unknown[]>
  >(async () => []);
  const findRunById = jest.fn<() => Promise<unknown>>(async () => null);
  const extractPdf = jest.fn();
  const processDocument = jest.fn();
  const prepareDictionary = jest.fn();
  const resolveMatches = jest.fn();
  const createSkills = jest.fn();
  const createExperiences = jest.fn();
  const createEducations = jest.fn();
  const open = jest.fn();
  const saveProfile = jest.fn(async () => savedProfile);
  const removeProfile = jest.fn(async () => undefined);
  const createProfilePointer = jest.fn(async () => ({ id: 41n }));
  const findLatestProfileByVersion = jest.fn();
  const lockProfile = jest.fn(async () => undefined);
  const createCorrection = jest.fn(async () => ({ id: 51n }));
  const readProfile = jest.fn();
  const enqueueResumeParse = jest.fn(async () => undefined);
  const findAvailableResumeVersionById = jest.fn(async () => source);
  const findCandidateOwnedResumeVersion = jest.fn<
    () => Promise<typeof source | null>
  >(async () => source);
  const findActiveByCodeAndType = jest.fn<
    () => Promise<typeof pipeline | null>
  >(async () => pipeline);
  const isStale = jest.fn(() => false);
  const staleFailure = jest.fn(() => ({
    code: 'AI_RUN_STALE',
    message: 'AI run exceeded the recovery threshold',
  }));

  findLatestByResumeVersionAndPipeline.mockResolvedValue(latest as never);
  findByIdWithResult.mockResolvedValue(latest as never);
  claim.mockResolvedValue({
    id: latest.id,
    publicId: latest.publicId,
    claimToken: CLAIM_TOKEN,
    startedAt: new Date(),
  } as never);
  heartbeat.mockResolvedValue(true as never);
  lockClaim.mockResolvedValue(true as never);
  // Progress is cosmetic; false = nothing changed, so no realtime hint is added.
  markProgress.mockResolvedValue(false as never);
  markSucceeded.mockResolvedValue(true as never);
  markFailed.mockResolvedValue(true as never);
  markFailedUnclaimed.mockResolvedValue(true as never);
  markStaleFailed.mockResolvedValue(true as never);
  markRetryPending.mockResolvedValue(true as never);

  const applySuggestedName = jest.fn(async () => undefined);
  const txClient = {};
  const realtime = { resumeParseChanged: jest.fn(async () => undefined) };
  const service = new ResumeParsingService(
    { $transaction: transaction } as unknown as PrismaService,
    { extract: extractPdf } as unknown as PdfDocumentService,
    { process: processDocument } as unknown as ResumeDocumentProcessor,
    {
      isStale,
      staleFailure,
      staleCutoff: () => STALE_CUTOFF,
      heartbeatIntervalMs: () => options.heartbeatMs ?? 30_000,
    } as unknown as AiRunPolicyService,
    { enqueueResumeParse } as unknown as AsyncJobQueueService,
    { open } as unknown as FileStorageService,
    { findActiveByCodeAndType } as unknown as AiPipelineVersionsRepository,
    {
      lockCandidateOwnedAvailableResumeVersion: jest.fn(async () => source),
      findCandidateOwnedResumeVersion,
      findAvailableResumeVersionById,
    } as unknown as ResumeParsingSourceRepository,
    {
      findLatestByResumeVersionAndPipeline,
      create,
      findByIdWithResult,
      findByPublicIdWithPipeline,
      claim,
      heartbeat,
      lockClaim,
      markProgress,
      markSucceeded,
      markFailed,
      markFailedUnclaimed,
      markStaleFailed,
      markRetryPending,
      findLatestSummariesByResumeVersionIds,
      findLatestProfiledSucceededByResumeVersionIds,
      findById: findRunById,
    } as unknown as ResumeParseRunsRepository,
    {
      prepareDictionary,
      resolveMatches,
    } as unknown as ResumeSkillExtractionService,
    { createMany: createSkills } as unknown as ResumeSkillsRepository,
    { createMany: createExperiences } as unknown as ResumeExperiencesRepository,
    { createMany: createEducations } as unknown as ResumeEducationsRepository,
    {
      save: saveProfile,
      remove: removeProfile,
    } as unknown as ResumeProfileStorageService,
    {
      create: createProfilePointer,
      findLatestByResumeVersionId: findLatestProfileByVersion,
      lockById: lockProfile,
    } as unknown as ResumeParseProfilesRepository,
    {
      create: createCorrection,
    } as unknown as ResumeProfileCorrectionsRepository,
    { read: readProfile } as unknown as ResumeProfileReaderService,
    realtime as unknown as DomainRealtimePublisher,
    {
      applySuggestedNameForParseRun: applySuggestedName,
    } as unknown as ResumesRepository,
  );
  void txClient;

  return {
    service,
    transaction,
    realtime,
    findLatestByResumeVersionAndPipeline,
    create,
    findByIdWithResult,
    findByPublicIdWithPipeline,
    markProgress,
    markSucceeded,
    markFailed,
    markRetryPending,
    findLatestSummariesByResumeVersionIds,
    findLatestProfiledSucceededByResumeVersionIds,
    findRunById,
    extractPdf,
    processDocument,
    prepareDictionary,
    resolveMatches,
    createSkills,
    createExperiences,
    createEducations,
    open,
    saveProfile,
    removeProfile,
    createProfilePointer,
    findLatestProfileByVersion,
    lockProfile,
    createCorrection,
    readProfile,
    enqueueResumeParse,
    findAvailableResumeVersionById,
    findCandidateOwnedResumeVersion,
    isStale,
    findActiveByCodeAndType,
    staleFailure,
    claim,
    heartbeat,
    lockClaim,
    markFailedUnclaimed,
    markStaleFailed,
    applySuggestedName,
  };
}

function arrangeSuccessfulProfileRun(
  mocks: ReturnType<typeof createService>,
): void {
  mocks.open.mockResolvedValue({
    stream: Readable.from([Buffer.from('pdf')]),
    fileObject: { uploadedByUserId: 9n },
  } as never);
  mocks.extractPdf.mockResolvedValue({
    text: 'Resume',
    pageCount: 1,
    textLength: 6,
    warnings: [],
    pages: [],
    links: [],
    ocrIdentity: null,
  } as never);
  mocks.prepareDictionary.mockResolvedValue({
    skills: [],
    aliases: [],
    canonicalById: new Map(),
  } as never);
  mocks.processDocument.mockResolvedValue({
    intelligence: intelligenceResponse,
    profile,
    suggestedName: 'Backend Developer – Node.js',
    inference: { llm: [] },
  } as never);
  mocks.resolveMatches.mockReturnValue([] as never);
  mocks.createSkills.mockResolvedValue(undefined as never);
  mocks.createExperiences.mockResolvedValue(undefined as never);
  mocks.createEducations.mockResolvedValue(undefined as never);
}

describe('ResumeParsingService reparse lifecycle', () => {
  it('reuses a successful run by default', async () => {
    const current = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'SUCCEEDED',
    };
    const { service, create, claim } = createService(current);

    await expect(
      service.parseForCandidate(resumeId, resumeVersionId, candidateProfileId),
    ).resolves.toEqual({ parseRun: current, reused: true });
    expect(create).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
  });

  it('creates a new run when a successful version is explicitly reparsed', async () => {
    const previous = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'SUCCEEDED',
    };
    const next = {
      id: 7n,
      publicId: 'ParseRun00002',
      status: 'PENDING',
    };
    const mocks = createService(previous);
    mocks.create.mockResolvedValue(next as never);
    mocks.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(previous as never)
      .mockResolvedValueOnce(next as never);
    mocks.findByIdWithResult.mockResolvedValue(next as never);

    await expect(
      mocks.service.parseForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
        { force: true },
      ),
    ).resolves.toEqual({ parseRun: next, reused: false });
    expect(mocks.create).toHaveBeenCalledWith(
      { resumeVersionId: source.id, pipelineVersionId: pipeline.id },
      expect.anything(),
    );
    expect(mocks.enqueueResumeParse).toHaveBeenCalledWith(next.publicId);
    expect(mocks.extractPdf).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it('reuses an in-flight run even when force reparse is requested', async () => {
    const processing = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'PROCESSING',
    };
    const { service, create, claim } = createService(processing);

    await expect(
      service.parseForCandidate(resumeId, resumeVersionId, candidateProfileId, {
        force: true,
      }),
    ).resolves.toEqual({ parseRun: processing, reused: true });
    expect(create).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
  });

  it('fails a stale in-flight run and replaces it with a new run', async () => {
    const stale = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'PROCESSING',
    };
    const next = {
      id: 7n,
      publicId: 'ParseRun00002',
      status: 'PENDING',
    };
    const mocks = createService(stale);
    mocks.isStale.mockReturnValue(true);
    mocks.create.mockResolvedValue(next as never);
    mocks.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(next as never);
    mocks.findByIdWithResult.mockResolvedValue(next as never);

    await expect(
      mocks.service.parseForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
      ),
    ).resolves.toEqual({ parseRun: next, reused: false });
    expect(mocks.markStaleFailed).toHaveBeenCalledWith(
      stale.id,
      STALE_CUTOFF,
      {
        errorCode: 'AI_RUN_STALE',
        errorMessage: 'AI run exceeded the recovery threshold',
      },
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueResumeParse).toHaveBeenCalledWith(next.publicId);
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it('processes a queued parse run and commits derived results atomically', async () => {
    const pending = {
      id: 8n,
      publicId: 'ParseRun00003',
      status: 'PENDING',
    };
    const mocks = createService(pending);
    mocks.open.mockResolvedValue({
      stream: Readable.from([Buffer.from('pdf')]),
      fileObject: { uploadedByUserId: 9n },
    } as never);
    mocks.extractPdf.mockResolvedValue({
      text: 'Resume',
      pageCount: 1,
      textLength: 6,
      warnings: [],
      pages: [],
      links: [],
      ocrIdentity: null,
    } as never);
    mocks.prepareDictionary.mockResolvedValue({
      skills: [],
      aliases: [],
      canonicalById: new Map(),
    } as never);
    mocks.processDocument.mockResolvedValue({
      intelligence: intelligenceResponse,
      profile,
      inference: { llm: [] },
    } as never);
    mocks.resolveMatches.mockReturnValue([] as never);
    mocks.createSkills.mockResolvedValue(undefined as never);
    mocks.createExperiences.mockResolvedValue(undefined as never);
    mocks.createEducations.mockResolvedValue(undefined as never);

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.claim).toHaveBeenCalledWith(pending.publicId);
    expect(mocks.lockClaim).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.anything(),
    );
    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({ detectedLanguage: 'en' }),
      expect.anything(),
    );
    expect(mocks.markFailed).not.toHaveBeenCalled();
    // The worker's already-read PDF bytes reach the processor, not a re-download.
    expect(mocks.processDocument).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Resume' }),
      { file: Buffer.from('pdf'), pageCount: 1 },
      undefined,
      expect.any(Function),
    );
    expect(mocks.saveProfile).toHaveBeenCalledWith(
      'profiles',
      pending.id,
      profile,
      9n,
    );
    expect(mocks.createProfilePointer).toHaveBeenCalledWith(
      {
        parseRunId: pending.id,
        resumeVersionId: source.id,
        schemaVersion: 'profile-1',
        profileFileObjectId: savedProfile.fileObjectId,
        sha256: savedProfile.sha256,
        sizeBytes: savedProfile.sizeBytes,
      },
      expect.anything(),
    );
    expect(mocks.removeProfile).not.toHaveBeenCalled();
  });

  it('removes the stored profile object when the transaction fails', async () => {
    const pending = { id: 11n, publicId: 'ParseRun00020', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);
    mocks.createSkills.mockRejectedValue(new Error('db down') as never);

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).rejects.toMatchObject({ code: 'RESUME_PARSING_FAILED' });
    expect(mocks.removeProfile).toHaveBeenCalledWith(savedProfile.fileObjectId);
  });

  it('still succeeds without a pointer when profile storage fails', async () => {
    const pending = { id: 12n, publicId: 'ParseRun00021', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);
    mocks.saveProfile.mockRejectedValue(new Error('storage down') as never);

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.createProfilePointer).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({
        warnings: expect.arrayContaining(['PROFILE_NOT_STORED']),
      }),
      expect.anything(),
    );
  });

  it('applies the suggested name in the success transaction after markSucceeded', async () => {
    const pending = { id: 13n, publicId: 'ParseRun00022', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);

    await mocks.service.processQueuedRun(pending.publicId);

    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({
        rawOutput: expect.objectContaining({
          suggestedName: 'Backend Developer – Node.js',
        }),
      }),
      expect.anything(),
    );
    expect(mocks.applySuggestedName).toHaveBeenCalledWith(
      pending.id,
      'Backend Developer – Node.js',
      expect.anything(),
    );
    expect(mocks.markSucceeded.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.applySuggestedName.mock.invocationCallOrder[0],
    );
  });

  it('still applies the suggested name when profile storage fails', async () => {
    const pending = { id: 14n, publicId: 'ParseRun00023', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);
    mocks.saveProfile.mockRejectedValue(new Error('storage down') as never);

    await mocks.service.processQueuedRun(pending.publicId);

    expect(mocks.applySuggestedName).toHaveBeenCalledWith(
      pending.id,
      'Backend Developer – Node.js',
      expect.anything(),
    );
  });

  it('does not touch the name when the claim is lost before the commit', async () => {
    const pending = { id: 15n, publicId: 'ParseRun00024', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);
    mocks.lockClaim.mockResolvedValue(false as never);

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.applySuggestedName).not.toHaveBeenCalled();
  });

  it('persists the processor fallback result without storing a profile', async () => {
    const pending = { id: 10n, publicId: 'ParseRun00005', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);
    const fallbackIntelligence = {
      ...intelligenceResponse,
      detectedLanguage: null,
      experienceSummary: { summedMonths: 19, uniqueMonths: 12 },
      warnings: ['V1_FALLBACK', 'PROFILE_NOT_STORED'],
    };
    mocks.processDocument.mockResolvedValue({
      intelligence: fallbackIntelligence,
      profile: null,
      inference: { llm: [] },
    } as never);

    await mocks.service.processQueuedRun(pending.publicId);

    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({
        rawOutput: expect.objectContaining({
          intelligence: expect.objectContaining({
            experienceSummary: { summedMonths: 19, uniqueMonths: 12 },
          }),
        }),
        warnings: expect.arrayContaining(['V1_FALLBACK', 'PROFILE_NOT_STORED']),
      }),
      expect.anything(),
    );
    expect(mocks.saveProfile).not.toHaveBeenCalled();
    expect(mocks.createProfilePointer).not.toHaveBeenCalled();
  });

  it('records actual inference identities only in internal raw output', async () => {
    const pending = { id: 13n, publicId: 'ParseRun00022', status: 'PENDING' };
    const mocks = createService(pending);
    arrangeSuccessfulProfileRun(mocks);
    const llm = [{ provider: 'anthropic', model: 'remote', configHash: 'h' }];
    const ocr = {
      provider: 'openai-compatible',
      model: 'v',
      revision: null,
      configHash: 'o',
    };
    mocks.extractPdf.mockResolvedValue({
      text: 'Resume',
      pageCount: 1,
      textLength: 6,
      warnings: [],
      pages: [],
      links: [],
      ocrIdentity: ocr,
    } as never);
    mocks.processDocument.mockResolvedValue({
      intelligence: intelligenceResponse,
      profile,
      inference: { llm },
    } as never);

    await mocks.service.processQueuedRun(pending.publicId);

    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({
        rawOutput: expect.objectContaining({ inference: { llm, ocr } }),
      }),
      expect.anything(),
    );
    expect(mocks.saveProfile).toHaveBeenCalledWith(
      'profiles',
      pending.id,
      profile,
      9n,
    );
  });

  it('returns transient AI failures to PENDING for BullMQ retry', async () => {
    const pending = {
      id: 9n,
      publicId: 'ParseRun00004',
      status: 'PENDING',
    };
    const mocks = createService(pending);
    mocks.open.mockResolvedValue({
      stream: Readable.from([Buffer.from('pdf')]),
      fileObject: { uploadedByUserId: 9n },
    } as never);
    mocks.extractPdf.mockRejectedValue(
      new AiClientError('AI_UNAVAILABLE', 'AI offline') as never,
    );

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).rejects.toMatchObject({
      code: 'AI_UNAVAILABLE',
      retryable: true,
    });
    expect(mocks.markRetryPending).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({ errorCode: 'AI_UNAVAILABLE' }),
    );
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'retries OCR loading only before the final attempt (final=%s)',
    async (finalAttempt) => {
      const pending = { id: 19n, publicId: 'ParseRun00006', status: 'PENDING' };
      const mocks = createService(pending);
      mocks.open.mockResolvedValue({
        stream: Readable.from([Buffer.from('pdf')]),
        fileObject: { uploadedByUserId: 9n },
      } as never);
      mocks.extractPdf.mockRejectedValue(
        new AiClientError(
          'OCR_RUNTIME_LOADING',
          'OCR is initializing',
        ) as never,
      );
      await expect(
        mocks.service.processQueuedRun(pending.publicId, { finalAttempt }),
      ).rejects.toMatchObject({
        code: 'OCR_RUNTIME_LOADING',
        retryable: true,
      });
      expect(
        finalAttempt ? mocks.markFailed : mocks.markRetryPending,
      ).toHaveBeenCalledWith(
        pending.id,
        CLAIM_TOKEN,
        expect.objectContaining({ errorCode: 'OCR_RUNTIME_LOADING' }),
      );
      expect(
        finalAttempt ? mocks.markRetryPending : mocks.markFailed,
      ).not.toHaveBeenCalled();
      expect(mocks.processDocument).not.toHaveBeenCalled();
    },
  );

  it.each(['OCR_BUSY', 'OCR_TIMEOUT'])(
    'treats %s as retryable until the final attempt',
    async (code) => {
      for (const finalAttempt of [false, true]) {
        const pending = {
          id: 29n,
          publicId: 'ParseRun00008',
          status: 'PENDING',
        };
        const mocks = createService(pending);
        mocks.open.mockResolvedValue({
          stream: Readable.from([Buffer.from('pdf')]),
          fileObject: { uploadedByUserId: 9n },
        } as never);
        mocks.extractPdf.mockRejectedValue(
          new AiClientError(code, 'OCR capacity') as never,
        );
        await expect(
          mocks.service.processQueuedRun(pending.publicId, { finalAttempt }),
        ).rejects.toMatchObject({ code, retryable: true });
        expect(
          finalAttempt ? mocks.markFailed : mocks.markRetryPending,
        ).toHaveBeenCalledWith(
          pending.id,
          CLAIM_TOKEN,
          expect.objectContaining({ errorCode: code }),
        );
        expect(
          finalAttempt ? mocks.markRetryPending : mocks.markFailed,
        ).not.toHaveBeenCalled();
      }
    },
  );

  it('keeps the image budget failure terminal', async () => {
    const pending = { id: 30n, publicId: 'ParseRun00009', status: 'PENDING' };
    const mocks = createService(pending);
    mocks.open.mockResolvedValue({
      stream: Readable.from([Buffer.from('pdf')]),
      fileObject: { uploadedByUserId: 9n },
    } as never);
    mocks.extractPdf.mockRejectedValue(
      new AiClientError('PDF_IMAGE_BUDGET_EXCEEDED', 'too large') as never,
    );
    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).rejects.toMatchObject({
      code: 'PDF_IMAGE_BUDGET_EXCEEDED',
      retryable: false,
    });
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
  });

  it('fails a nonterminal run queued under a superseded pipeline without computing', async () => {
    const pending = { id: 31n, publicId: 'ParseRun00010', status: 'PENDING' };
    const mocks = createService(pending);
    mocks.findActiveByCodeAndType.mockResolvedValue({ ...pipeline, id: 99n });
    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).rejects.toMatchObject({
      code: 'PARSER_PIPELINE_SUPERSEDED',
      retryable: false,
    });
    expect(mocks.markFailedUnclaimed).toHaveBeenCalledWith(pending.id, {
      errorCode: 'PARSER_PIPELINE_SUPERSEDED',
      errorMessage:
        'Analysis needs to be requested again after a processing update',
    });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.extractPdf).not.toHaveBeenCalled();
  });

  it('fails a queued run when the active parser pipeline is missing', async () => {
    const pending = { id: 32n, publicId: 'ParseRun00011', status: 'PENDING' };
    const mocks = createService(pending);
    mocks.findActiveByCodeAndType.mockResolvedValue(null);
    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).rejects.toMatchObject({
      code: 'PARSER_PIPELINE_NOT_CONFIGURED',
      retryable: false,
    });
    expect(mocks.markFailedUnclaimed).toHaveBeenCalledWith(pending.id, {
      errorCode: 'PARSER_PIPELINE_NOT_CONFIGURED',
      errorMessage: 'Processing configuration is unavailable',
    });
    expect(mocks.extractPdf).not.toHaveBeenCalled();
  });

  it('returns already-terminal history unchanged under a superseded pipeline', async () => {
    const done = { id: 33n, publicId: 'ParseRun00012', status: 'SUCCEEDED' };
    const mocks = createService(done);
    mocks.findActiveByCodeAndType.mockResolvedValue({ ...pipeline, id: 99n });
    await expect(
      mocks.service.processQueuedRun(done.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it('marks malformed source input terminal without scheduling a retry', async () => {
    const pending = {
      id: 10n,
      publicId: 'ParseRun00005',
      status: 'PENDING',
    };
    const mocks = createService(pending);
    mocks.open.mockResolvedValue({ stream: Readable.from([]) } as never);

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).rejects.toMatchObject({
      code: 'SOURCE_FILE_EMPTY',
      retryable: false,
    });
    expect(mocks.markFailed).toHaveBeenCalledWith(
      pending.id,
      CLAIM_TOKEN,
      expect.objectContaining({ errorCode: 'SOURCE_FILE_EMPTY' }),
    );
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
  });
});

describe('ResumeParsingService realtime hints', () => {
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const pendingRun = { id: 8n, publicId: 'ParseRun00003', status: 'PENDING' };

  function holdCommit(mocks: ReturnType<typeof createService>) {
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    mocks.transaction.mockImplementation(
      async (callback: (tx: object) => unknown) => {
        const value = await callback({});
        await gate;
        return value;
      },
    );
    return release;
  }

  it('hints a new run only after the prepare transaction commits', async () => {
    const previous = { id: 5n, publicId: 'ParseRun00001', status: 'SUCCEEDED' };
    const next = { id: 7n, publicId: 'ParseRun00002', status: 'PENDING' };
    const mocks = createService(previous);
    mocks.create.mockResolvedValue(next as never);
    mocks.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(previous as never)
      .mockResolvedValueOnce(next as never);
    mocks.findByIdWithResult.mockResolvedValue(next as never);
    const release = holdCommit(mocks);

    const result = mocks.service.parseForCandidate(
      resumeId,
      resumeVersionId,
      candidateProfileId,
      { force: true },
    );
    await flush();
    expect(mocks.create).toHaveBeenCalled();
    expect(mocks.realtime.resumeParseChanged).not.toHaveBeenCalled();

    release();
    await result;
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledTimes(1);
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledWith(
      next.publicId,
    );
  });

  it('hints the committed run even when the follow-up enqueue fails', async () => {
    const previous = { id: 5n, publicId: 'ParseRun00001', status: 'SUCCEEDED' };
    const next = { id: 7n, publicId: 'ParseRun00002', status: 'PENDING' };
    const mocks = createService(previous);
    mocks.create.mockResolvedValue(next as never);
    mocks.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(previous as never)
      .mockResolvedValueOnce(next as never);
    mocks.enqueueResumeParse.mockRejectedValue(
      new Error('queue down') as never,
    );

    await expect(
      mocks.service.parseForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
        { force: true },
      ),
    ).rejects.toMatchObject({ response: { code: 'QUEUE_UNAVAILABLE' } });
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledWith(
      next.publicId,
    );
  });

  it('does not hint when the prepare transaction rolls back or a run is reused', async () => {
    const reusable = { id: 5n, publicId: 'ParseRun00001', status: 'PENDING' };
    const reused = createService(reusable);
    await reused.service.parseForCandidate(
      resumeId,
      resumeVersionId,
      candidateProfileId,
    );
    expect(reused.realtime.resumeParseChanged).not.toHaveBeenCalled();

    const succeeded = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'SUCCEEDED',
    };
    const next = { id: 7n, publicId: 'ParseRun00002', status: 'PENDING' };
    const rolledBack = createService(succeeded);
    rolledBack.create.mockResolvedValue(next as never);
    rolledBack.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(succeeded as never)
      .mockResolvedValueOnce(next as never);
    rolledBack.transaction.mockImplementation(
      async (callback: (tx: object) => unknown) => {
        await callback({});
        throw new Error('commit failed');
      },
    );
    await expect(
      rolledBack.service.parseForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
        { force: true },
      ),
    ).rejects.toThrow('commit failed');
    expect(rolledBack.realtime.resumeParseChanged).not.toHaveBeenCalled();
  });

  it('hints processing immediately and success only after the result transaction commits', async () => {
    const mocks = createService(pendingRun);
    arrangeSuccessfulProfileRun(mocks);
    const release = holdCommit(mocks);

    const done = mocks.service.processQueuedRun(pendingRun.publicId);
    await flush();
    await flush();
    expect(mocks.markSucceeded).toHaveBeenCalled();
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledTimes(1);

    release();
    await done;
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledTimes(2);
    expect(
      mocks.realtime.resumeParseChanged.mock.invocationCallOrder[1],
    ).toBeGreaterThan(mocks.markSucceeded.mock.invocationCallOrder[0]!);
    expect(mocks.realtime.resumeParseChanged).toHaveBeenLastCalledWith(
      pendingRun.publicId,
    );
  });

  it('does not hint success when the result transaction fails', async () => {
    const mocks = createService(pendingRun);
    arrangeSuccessfulProfileRun(mocks);
    mocks.createSkills.mockRejectedValue(new Error('db down') as never);

    await expect(
      mocks.service.processQueuedRun(pendingRun.publicId),
    ).rejects.toMatchObject({ code: 'RESUME_PARSING_FAILED' });
    // processing + failure only; never a success hint.
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledTimes(2);
    expect(
      mocks.realtime.resumeParseChanged.mock.invocationCallOrder[1],
    ).toBeGreaterThan(mocks.markRetryPending.mock.invocationCallOrder[0]!);
  });

  it('does not hint when this worker lost the claim', async () => {
    const mocks = createService(pendingRun);
    mocks.claim.mockResolvedValue(null as never);

    await mocks.service.processQueuedRun(pendingRun.publicId);
    expect(mocks.realtime.resumeParseChanged).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it('neither writes nor hints when the claim is lost before the result commits', async () => {
    const mocks = createService(pendingRun);
    arrangeSuccessfulProfileRun(mocks);
    mocks.lockClaim.mockResolvedValue(false as never);

    await expect(
      mocks.service.processQueuedRun(pendingRun.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.createSkills).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
    expect(mocks.removeProfile).toHaveBeenCalledWith(savedProfile.fileObjectId);
    // Only the processing hint; no success or failure hint.
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledTimes(1);
  });

  it('does not deliver an owned PROCESSING run and writes nothing', async () => {
    const mocks = createService({ ...pendingRun, status: 'PROCESSING' });

    await expect(
      mocks.service.processQueuedRun(pendingRun.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.markFailedUnclaimed).not.toHaveBeenCalled();
    expect(mocks.realtime.resumeParseChanged).not.toHaveBeenCalled();
  });

  it('stops every persist step once a heartbeat reports the claim lost', async () => {
    const mocks = createService(pendingRun, { heartbeatMs: 2 });
    arrangeSuccessfulProfileRun(mocks);
    mocks.heartbeat.mockResolvedValue(false as never);
    mocks.extractPdf.mockImplementation((async () => {
      await sleep(40);
      return {
        text: 'Resume',
        pageCount: 1,
        textLength: 6,
        warnings: [],
        pages: [],
        links: [],
        ocrIdentity: null,
      };
    }) as never);

    await expect(
      mocks.service.processQueuedRun(pendingRun.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.heartbeat).toHaveBeenCalledWith(pendingRun.id, CLAIM_TOKEN);
    expect(mocks.processDocument).not.toHaveBeenCalled();
    expect(mocks.saveProfile).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
  });

  it('does not hint a failure write that changed no row', async () => {
    const mocks = createService(pendingRun);
    mocks.open.mockResolvedValue({
      stream: Readable.from([Buffer.from('pdf')]),
      fileObject: { uploadedByUserId: 9n },
    } as never);
    mocks.extractPdf.mockRejectedValue(
      new AiClientError('AI_UNAVAILABLE', 'AI offline') as never,
    );
    mocks.markRetryPending.mockResolvedValue(false as never);

    await expect(
      mocks.service.processQueuedRun(pendingRun.publicId),
    ).resolves.toBeUndefined();
    // Only the processing hint.
    expect(mocks.realtime.resumeParseChanged).toHaveBeenCalledTimes(1);
  });
});

describe('ResumeParsingService candidate profile', () => {
  const pointer = {
    id: 41n,
    publicId: 'Profile00001',
    profileFileObjectId: 31n,
    sha256: 'a'.repeat(64),
  };
  const run = { id: 1n, publicId: 'ParseRun00001', status: 'SUCCEEDED' };
  const validCorrection = {
    summary: {
      title: null,
      text: 'Backend developer',
      evidence: { text: 'Backend developer', start: 0, end: 17, page: 1 },
    },
  };

  it('returns NotFound for a version the candidate does not own', async () => {
    const mocks = createService(run);
    mocks.findCandidateOwnedResumeVersion.mockResolvedValue(null);
    await expect(
      mocks.service.getProfileForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      mocks.service.correctProfileForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
        9n,
        validCorrection,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reports UNAVAILABLE when the version has no stored profile', async () => {
    const mocks = createService(run);
    mocks.findLatestProfileByVersion.mockResolvedValue(null as never);
    await expect(
      mocks.service.getProfileForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
      ),
    ).resolves.toEqual({ status: 'UNAVAILABLE' });
  });

  it('returns the merged profile with its public id and corrected flag', async () => {
    const mocks = createService(run);
    mocks.findLatestProfileByVersion.mockResolvedValue(pointer as never);
    mocks.readProfile.mockResolvedValue({
      profile,
      corrected: true,
      correction: null,
    } as never);
    await expect(
      mocks.service.getProfileForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
      ),
    ).resolves.toEqual({
      status: 'READY',
      profileId: 'Profile00001',
      profile,
      corrected: true,
    });
  });

  it('rejects non-correctable keys before touching storage', async () => {
    const mocks = createService(run);
    await expect(
      mocks.service.correctProfileForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
        9n,
        { experiences: [] },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.saveProfile).not.toHaveBeenCalled();
  });

  it('stores each correction as a new object merged with the previous one', async () => {
    const mocks = createService(run);
    mocks.findLatestProfileByVersion.mockResolvedValue(pointer as never);
    const previous = {
      languages: [],
    };
    mocks.readProfile
      .mockResolvedValueOnce({
        profile,
        corrected: false,
        correction: null,
      } as never)
      .mockResolvedValueOnce({
        profile,
        corrected: true,
        correction: null,
      } as never)
      .mockResolvedValueOnce({
        profile,
        corrected: true,
        correction: previous,
      } as never)
      .mockResolvedValue({
        profile,
        corrected: true,
        correction: null,
      } as never);

    await mocks.service.correctProfileForCandidate(
      resumeId,
      resumeVersionId,
      candidateProfileId,
      9n,
      validCorrection,
    );
    await mocks.service.correctProfileForCandidate(
      resumeId,
      resumeVersionId,
      candidateProfileId,
      9n,
      validCorrection,
    );

    expect(mocks.lockProfile).toHaveBeenCalledTimes(2);
    expect(mocks.saveProfile).toHaveBeenNthCalledWith(
      1,
      'corrections',
      pointer.id,
      { schemaVersion: 'profile-1', ...validCorrection },
      9n,
    );
    expect(mocks.saveProfile).toHaveBeenNthCalledWith(
      2,
      'corrections',
      pointer.id,
      { schemaVersion: 'profile-1', languages: [], ...validCorrection },
      9n,
    );
    expect(mocks.createCorrection).toHaveBeenCalledTimes(2);
    expect(mocks.createCorrection).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: pointer.id,
        fileObjectId: savedProfile.fileObjectId,
        authorUserId: 9n,
      }),
      expect.anything(),
    );
  });

  it('removes the correction object when the row insert fails', async () => {
    const mocks = createService(run);
    mocks.findLatestProfileByVersion.mockResolvedValue(pointer as never);
    mocks.readProfile.mockResolvedValue({
      profile,
      corrected: false,
      correction: null,
    } as never);
    mocks.createCorrection.mockRejectedValue(new Error('db down') as never);
    await expect(
      mocks.service.correctProfileForCandidate(
        resumeId,
        resumeVersionId,
        candidateProfileId,
        9n,
        validCorrection,
      ),
    ).rejects.toThrow('db down');
    expect(mocks.removeProfile).toHaveBeenCalledWith(savedProfile.fileObjectId);
  });
});

describe('ResumeParsingService analysis state', () => {
  const run = { id: 5n, publicId: 'ParseRun00001', status: 'SUCCEEDED' };
  const summary = (status: string, profiles: Array<{ id: bigint }> = []) => ({
    id: 9n,
    resumeVersionId: 5n,
    status,
    createdAt: new Date('2026-11-15T00:00:00.000Z'),
    startedAt: null,
    profiles,
  });

  it('does not look at snapshots when the application has no pin', async () => {
    const f = createService(run);
    f.findLatestSummariesByResumeVersionIds.mockResolvedValue([
      summary('SUCCEEDED', [{ id: 1n }]),
    ]);
    await expect(f.service.getAnalysisState(5n)).resolves.toEqual({
      status: 'SUCCEEDED',
      canRetry: false,
      profileAvailable: true,
      newerAnalysisAvailable: false,
      progress: null,
    });
    expect(f.findRunById).not.toHaveBeenCalled();
    expect(
      f.findLatestProfiledSucceededByResumeVersionIds,
    ).not.toHaveBeenCalled();
  });

  it('reports a newer completed analysis than the pinned one', async () => {
    const f = createService(run);
    f.findLatestSummariesByResumeVersionIds.mockResolvedValue([
      summary('SUCCEEDED', [{ id: 1n }]),
    ]);
    f.findRunById.mockResolvedValue({
      id: 3n,
      createdAt: new Date('2026-11-10T00:00:00.000Z'),
    });
    f.findLatestProfiledSucceededByResumeVersionIds.mockResolvedValue([
      {
        id: 9n,
        resumeVersionId: 5n,
        createdAt: new Date('2026-11-15T00:00:00.000Z'),
      },
    ]);
    await expect(f.service.getAnalysisState(5n, 3n)).resolves.toMatchObject({
      newerAnalysisAvailable: true,
    });
  });

  it('does not report the pinned run itself as newer', async () => {
    const f = createService(run);
    const createdAt = new Date('2026-11-15T00:00:00.000Z');
    f.findLatestSummariesByResumeVersionIds.mockResolvedValue([
      summary('SUCCEEDED', [{ id: 1n }]),
    ]);
    f.findRunById.mockResolvedValue({ id: 9n, createdAt });
    f.findLatestProfiledSucceededByResumeVersionIds.mockResolvedValue([
      { id: 9n, resumeVersionId: 5n, createdAt },
    ]);
    await expect(f.service.getAnalysisState(5n, 9n)).resolves.toMatchObject({
      newerAnalysisAvailable: false,
    });
  });
});
