import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { PublicJobsService } from '../jobs/public-jobs.service';
import { CandidateProfilesRepository } from './repositories/candidate-profiles.repository';
import { SavedJobsRepository } from './repositories/saved-jobs.repository';
import { SavedJobsService } from './saved-jobs.service';

const userId = 1n;
const candidateProfileId = 10n;
const jobId = 20n;
const jobPublicId = '01K50M2JOB12';
const savedAt = new Date('2026-09-13T12:00:00.000Z');

function createMocks() {
  const findByUserId = jest.fn().mockResolvedValue({ id: candidateProfileId });
  const find = jest.fn().mockResolvedValue(null);
  const save = jest
    .fn()
    .mockResolvedValue({ id: 1n, candidateProfileId, jobId, savedAt });
  const unsave = jest.fn().mockResolvedValue({ count: 1 });
  const getDetail = jest
    .fn()
    .mockResolvedValue({
      job: { id: jobId, publicId: jobPublicId },
      version: {},
    });
  const candidateProfilesRepository = {
    findByUserId,
  } as unknown as CandidateProfilesRepository;
  const savedJobsRepository = {
    find,
    save,
    unsave,
  } as unknown as SavedJobsRepository;
  const publicJobsService = { getDetail } as unknown as PublicJobsService;
  return {
    service: new SavedJobsService(
      candidateProfilesRepository,
      savedJobsRepository,
      publicJobsService,
    ),
    mocks: { findByUserId, find, save, unsave, getDetail },
  };
}

describe('SavedJobsService', () => {
  it('returns unsaved status for a public job', async () => {
    const { service, mocks } = createMocks();
    await expect(service.status(userId, jobPublicId)).resolves.toEqual({
      saved: false,
      savedAt: null,
    });
    expect(mocks.find).toHaveBeenCalledWith(candidateProfileId, jobId);
  });

  it('returns saved status with timestamp', async () => {
    const { service, mocks } = createMocks();
    mocks.find.mockResolvedValue({
      id: 1n,
      candidateProfileId,
      jobId,
      savedAt,
    });
    await expect(service.status(userId, jobPublicId)).resolves.toEqual({
      saved: true,
      savedAt,
    });
  });

  it('saves idempotently through the repository', async () => {
    const { service, mocks } = createMocks();
    await expect(service.save(userId, jobPublicId)).resolves.toEqual({
      saved: true,
      savedAt,
    });
    expect(mocks.save).toHaveBeenCalledWith(candidateProfileId, jobId);
  });

  it('unsaves idempotently through deleteMany', async () => {
    const { service, mocks } = createMocks();
    await expect(service.unsave(userId, jobPublicId)).resolves.toEqual({
      saved: false,
      savedAt: null,
    });
    expect(mocks.unsave).toHaveBeenCalledWith(candidateProfileId, jobId);
  });

  it('requires an existing candidate profile before resolving the job', async () => {
    const { service, mocks } = createMocks();
    mocks.findByUserId.mockResolvedValue(null);
    await expect(service.save(userId, jobPublicId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(mocks.getDetail).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
