import { Readable } from 'node:stream';
import { describe, expect, it, jest } from '@jest/globals';
import type { AiClientService } from '../../infrastructure/ai/ai-client.service';
import type { AiRunPolicyService } from '../../infrastructure/ai/ai-run-policy.service';
import type { AiPipelineVersionsRepository } from '../../infrastructure/ai/repositories/ai-pipeline-versions.repository';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import type { FileStorageService } from '../files/file-storage.service';
import type { ResumeEducationsRepository } from './repositories/resume-educations.repository';
import type { ResumeExperiencesRepository } from './repositories/resume-experiences.repository';
import type { ResumeParseRunsRepository } from './repositories/resume-parse-runs.repository';
import type { ResumeParsingSourceRepository } from './repositories/resume-parsing-source.repository';
import type { ResumeSkillsRepository } from './repositories/resume-skills.repository';
import { ResumeParsingService } from './resume-parsing.service';
import type { ResumeSkillExtractionService } from './resume-skill-extraction.service';

const source = {
  id: '0198c8e8-0000-7000-8000-000000000001',
  resumeId: '0198c8e8-0000-7000-8000-000000000002',
  versionNo: 1,
  fileObjectId: '0198c8e8-0000-7000-8000-000000000003',
  originalFilename: 'cv.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 3n,
};
const pipeline = {
  id: '0198c8e8-0000-7000-8000-000000000004',
  config: {},
};

function createService(latest: { id: string; status: string }) {
  const transaction = jest.fn(async (callback: (tx: object) => unknown) =>
    callback({}),
  );
  const findLatestByResumeVersionAndPipeline = jest.fn();
  const create = jest.fn();
  const findByIdWithResult = jest.fn();
  const markProcessing = jest.fn();
  const markSucceeded = jest.fn();
  const markFailed = jest.fn();
  const extractResumeText = jest.fn();
  const extractResumeIntelligence = jest.fn();
  const prepareDictionary = jest.fn();
  const resolveMatches = jest.fn();
  const createSkills = jest.fn();
  const createExperiences = jest.fn();
  const createEducations = jest.fn();
  const open = jest.fn();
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

  const service = new ResumeParsingService(
    { $transaction: transaction } as unknown as PrismaService,
    {
      extractResumeText,
      extractResumeIntelligence,
    } as unknown as AiClientService,
    { isStale, staleFailure } as unknown as AiRunPolicyService,
    { open } as unknown as FileStorageService,
    {
      findActiveByCodeAndType: jest.fn(async () => pipeline),
    } as unknown as AiPipelineVersionsRepository,
    {
      lockCandidateOwnedAvailableResumeVersion: jest.fn(async () => source),
    } as unknown as ResumeParsingSourceRepository,
    {
      findLatestByResumeVersionAndPipeline,
      create,
      findByIdWithResult,
      markProcessing,
      markSucceeded,
      markFailed,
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
    markProcessing,
    markSucceeded,
    markFailed,
    extractResumeText,
    extractResumeIntelligence,
    prepareDictionary,
    resolveMatches,
    createSkills,
    createExperiences,
    createEducations,
    open,
    isStale,
    staleFailure,
  };
}

describe('ResumeParsingService reparse lifecycle', () => {
  it('reuses a successful run by default', async () => {
    const current = {
      id: '0198c8e8-0000-7000-8000-000000000005',
      status: 'SUCCEEDED',
    };
    const { service, create, markProcessing } = createService(current);

    await expect(
      service.parseForCandidate(
        source.resumeId,
        source.id,
        '0198c8e8-0000-7000-8000-000000000006',
      ),
    ).resolves.toEqual({ parseRun: current, reused: true });
    expect(create).not.toHaveBeenCalled();
    expect(markProcessing).not.toHaveBeenCalled();
  });

  it('creates a new run when a successful version is explicitly reparsed', async () => {
    const previous = {
      id: '0198c8e8-0000-7000-8000-000000000005',
      status: 'SUCCEEDED',
    };
    const next = {
      id: '0198c8e8-0000-7000-8000-000000000007',
      status: 'PENDING',
    };
    const completed = { ...next, status: 'SUCCEEDED' };
    const mocks = createService(previous);
    mocks.create.mockResolvedValue(next as never);
    mocks.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(previous as never)
      .mockResolvedValueOnce(next as never);
    mocks.findByIdWithResult.mockResolvedValue(completed as never);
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
      mocks.service.parseForCandidate(
        source.resumeId,
        source.id,
        '0198c8e8-0000-7000-8000-000000000006',
        { force: true },
      ),
    ).resolves.toEqual({ parseRun: completed, reused: false });
    expect(mocks.create).toHaveBeenCalledWith(
      { resumeVersionId: source.id, pipelineVersionId: pipeline.id },
      expect.anything(),
    );
    expect(mocks.markSucceeded).toHaveBeenCalledWith(
      next.id,
      expect.objectContaining({ detectedLanguage: 'en' }),
      expect.anything(),
    );
    expect(mocks.markFailed).not.toHaveBeenCalled();
  });

  it('reuses an in-flight run even when force reparse is requested', async () => {
    const processing = {
      id: '0198c8e8-0000-7000-8000-000000000005',
      status: 'PROCESSING',
    };
    const { service, create, markProcessing } = createService(processing);

    await expect(
      service.parseForCandidate(
        source.resumeId,
        source.id,
        '0198c8e8-0000-7000-8000-000000000006',
        { force: true },
      ),
    ).resolves.toEqual({ parseRun: processing, reused: true });
    expect(create).not.toHaveBeenCalled();
    expect(markProcessing).not.toHaveBeenCalled();
  });

  it('fails a stale in-flight run and replaces it with a new run', async () => {
    const stale = {
      id: '0198c8e8-0000-7000-8000-000000000005',
      status: 'PROCESSING',
    };
    const next = {
      id: '0198c8e8-0000-7000-8000-000000000007',
      status: 'PENDING',
    };
    const completed = { ...next, status: 'SUCCEEDED' };
    const mocks = createService(stale);
    mocks.isStale.mockReturnValue(true);
    mocks.create.mockResolvedValue(next as never);
    mocks.findLatestByResumeVersionAndPipeline
      .mockResolvedValueOnce(stale as never)
      .mockResolvedValueOnce(next as never);
    mocks.findByIdWithResult.mockResolvedValue(completed as never);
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
      mocks.service.parseForCandidate(
        source.resumeId,
        source.id,
        '0198c8e8-0000-7000-8000-000000000006',
      ),
    ).resolves.toEqual({ parseRun: completed, reused: false });
    expect(mocks.markFailed).toHaveBeenCalledWith(
      stale.id,
      {
        errorCode: 'AI_RUN_STALE',
        errorMessage: 'AI run exceeded the recovery threshold',
      },
      expect.anything(),
    );
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.markProcessing).toHaveBeenCalledWith(
      next.id,
      expect.any(Date),
    );
  });
});
