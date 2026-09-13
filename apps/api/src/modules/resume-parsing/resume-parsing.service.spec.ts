import { Readable } from 'node:stream';
import { describe, expect, it, jest } from '@jest/globals';
import type { AiClientService } from '../../infrastructure/ai/ai-client.service';
import { AiClientError } from '../../infrastructure/ai/ai-client.error';
import type { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import type { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { AsyncJobQueueService } from '../../infrastructure/queue/async-job-queue.service';
import type { FileStorageService } from '../files/file-storage.service';
import type { ResumeEducationsRepository } from './repositories/resume-educations.repository';
import type { ResumeExperiencesRepository } from './repositories/resume-experiences.repository';
import type { ResumeParseRunsRepository } from './repositories/resume-parse-runs.repository';
import type { ResumeParsingSourceRepository } from './repositories/resume-parsing-source.repository';
import type { ResumeSkillsRepository } from './repositories/resume-skills.repository';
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
const resumeId = 'Resume000001';
const resumeVersionId = 'Version000001';
const candidateProfileId = 6n;

function createService(latest: {
  id: bigint;
  publicId: string;
  status: string;
}) {
  const transaction = jest.fn(async (callback: (tx: object) => unknown) =>
    callback({}),
  );
  const findLatestByResumeVersionAndPipeline = jest.fn();
  const create = jest.fn();
  const findByIdWithResult = jest.fn();
  const findByPublicIdWithPipeline = jest.fn(async () => ({
    ...latest,
    resumeVersionId: source.id,
    pipelineVersion: pipeline,
  }));
  const markProcessing = jest.fn();
  const markSucceeded = jest.fn();
  const markFailed = jest.fn();
  const markRetryPending = jest.fn();
  const resetProcessingToPending = jest.fn();
  const extractResumeText = jest.fn();
  const extractResumeIntelligence = jest.fn();
  const prepareDictionary = jest.fn();
  const resolveMatches = jest.fn();
  const createSkills = jest.fn();
  const createExperiences = jest.fn();
  const createEducations = jest.fn();
  const open = jest.fn();
  const enqueueResumeParse = jest.fn(async () => undefined);
  const findAvailableResumeVersionById = jest.fn(async () => source);
  const isStale = jest.fn(() => false);
  const staleFailure = jest.fn(() => ({
    code: 'AI_RUN_STALE',
    message: 'AI run exceeded the recovery threshold',
  }));

  findLatestByResumeVersionAndPipeline.mockResolvedValue(latest as never);
  findByIdWithResult.mockResolvedValue(latest as never);
  markProcessing.mockResolvedValue(true as never);
  markSucceeded.mockResolvedValue(true as never);
  markFailed.mockResolvedValue(true as never);
  markRetryPending.mockResolvedValue(true as never);
  resetProcessingToPending.mockResolvedValue(true as never);

  const service = new ResumeParsingService(
    { $transaction: transaction } as unknown as PrismaService,
    {
      extractResumeText,
      extractResumeIntelligence,
    } as unknown as AiClientService,
    { isStale, staleFailure } as unknown as AiRunPolicyService,
    { enqueueResumeParse } as unknown as AsyncJobQueueService,
    { open } as unknown as FileStorageService,
    {
      findActiveByCodeAndType: jest.fn(async () => pipeline),
    } as unknown as AiPipelineVersionsRepository,
    {
      lockCandidateOwnedAvailableResumeVersion: jest.fn(async () => source),
      findAvailableResumeVersionById,
    } as unknown as ResumeParsingSourceRepository,
    {
      findLatestByResumeVersionAndPipeline,
      create,
      findByIdWithResult,
      findByPublicIdWithPipeline,
      markProcessing,
      markSucceeded,
      markFailed,
      markRetryPending,
      resetProcessingToPending,
    } as unknown as ResumeParseRunsRepository,
    {
      prepareDictionary,
      resolveMatches,
    } as unknown as ResumeSkillExtractionService,
    { createMany: createSkills } as unknown as ResumeSkillsRepository,
    { createMany: createExperiences } as unknown as ResumeExperiencesRepository,
    { createMany: createEducations } as unknown as ResumeEducationsRepository,
  );

  return {
    service,
    findLatestByResumeVersionAndPipeline,
    create,
    findByIdWithResult,
    findByPublicIdWithPipeline,
    markProcessing,
    markSucceeded,
    markFailed,
    markRetryPending,
    resetProcessingToPending,
    extractResumeText,
    extractResumeIntelligence,
    prepareDictionary,
    resolveMatches,
    createSkills,
    createExperiences,
    createEducations,
    open,
    enqueueResumeParse,
    findAvailableResumeVersionById,
    isStale,
    staleFailure,
  };
}

describe('ResumeParsingService reparse lifecycle', () => {
  it('reuses a successful run by default', async () => {
    const current = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'SUCCEEDED',
    };
    const { service, create, markProcessing } = createService(current);

    await expect(
      service.parseForCandidate(resumeId, resumeVersionId, candidateProfileId),
    ).resolves.toEqual({ parseRun: current, reused: true });
    expect(create).not.toHaveBeenCalled();
    expect(markProcessing).not.toHaveBeenCalled();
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
    expect(mocks.extractResumeText).not.toHaveBeenCalled();
    expect(mocks.markSucceeded).not.toHaveBeenCalled();
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it('reuses an in-flight run even when force reparse is requested', async () => {
    const processing = {
      id: 5n,
      publicId: 'ParseRun00001',
      status: 'PROCESSING',
    };
    const { service, create, markProcessing } = createService(processing);

    await expect(
      service.parseForCandidate(resumeId, resumeVersionId, candidateProfileId, {
        force: true,
      }),
    ).resolves.toEqual({ parseRun: processing, reused: true });
    expect(create).not.toHaveBeenCalled();
    expect(markProcessing).not.toHaveBeenCalled();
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
    expect(mocks.markFailed).toHaveBeenCalledWith(
      stale.id,
      {
        errorCode: 'AI_RUN_STALE',
        errorMessage: 'AI run exceeded the recovery threshold',
      },
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueResumeParse).toHaveBeenCalledWith(next.publicId);
    expect(mocks.markProcessing).not.toHaveBeenCalled();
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
    } as never);
    mocks.extractResumeText.mockResolvedValue({
      text: 'Resume',
      pageCount: 1,
      textLength: 6,
      warnings: [],
    } as never);
    mocks.prepareDictionary.mockResolvedValue({
      skills: [],
      aliases: [],
      canonicalById: new Map(),
    } as never);
    mocks.extractResumeIntelligence.mockResolvedValue({
      version: '2',
      detectedLanguage: 'en',
      sections: [],
      skills: [],
      experiences: [],
      educations: [],
      experienceSummary: { summedMonths: 0, uniqueMonths: 0 },
      warnings: [],
    } as never);
    mocks.resolveMatches.mockReturnValue([] as never);
    mocks.createSkills.mockResolvedValue(undefined as never);
    mocks.createExperiences.mockResolvedValue(undefined as never);
    mocks.createEducations.mockResolvedValue(undefined as never);

    await expect(
      mocks.service.processQueuedRun(pending.publicId),
    ).resolves.toBeUndefined();
    expect(mocks.markProcessing).toHaveBeenCalledWith(
      pending.id,
      expect.any(Date),
    );
    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      pending.id,
      expect.objectContaining({ detectedLanguage: 'en' }),
      expect.anything(),
    );
    expect(mocks.markFailed).not.toHaveBeenCalled();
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
    } as never);
    mocks.extractResumeText.mockRejectedValue(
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
      expect.objectContaining({ errorCode: 'AI_UNAVAILABLE' }),
    );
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
      expect.objectContaining({ errorCode: 'SOURCE_FILE_EMPTY' }),
    );
    expect(mocks.markRetryPending).not.toHaveBeenCalled();
  });
});
