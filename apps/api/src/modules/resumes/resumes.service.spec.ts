import { describe, expect, it, jest } from '@jest/globals';
import { Readable } from 'node:stream';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { FileStorageService } from '../files/file-storage.service';
import { ResumeVersionsRepository } from './repositories/resume-versions.repository';
import { ResumesRepository } from './repositories/resumes.repository';
import { ResumesService } from './resumes.service';

const CANDIDATE_PROFILE_ID = 1n;
const USER_ID = 2n;
const RESUME_ID = 10n;
const RESUME_2_ID = 11n;
const VERSION_ID = 20n;
const VERSION_2_ID = 21n;
const VERSION_3_ID = 22n;
const FILE_ID = 30n;

interface MockFileObject {
  id: bigint;
  storageProvider: string;
  bucket: string;
  objectKey: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: bigint;
  sha256: string;
  uploadedByUserId: bigint;
  status: string;
  createdAt: Date;
  deletedAt: Date | null;
}

interface MockResume {
  id: bigint;
  publicId: string;
  candidateProfileId: bigint;
  name: string;
  suggestedName: string | null;
  nameIsCustom: boolean;
  isDefault: boolean;
  currentVersionId: bigint | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

interface MockResumeVersion {
  id: bigint;
  publicId: string;
  resumeId: bigint;
  versionNo: number;
  fileObjectId: bigint;
  createdByUserId: bigint;
  createdAt: Date;
}

function fileInput() {
  return {
    bucket: 'resumes',
    objectKey: 'users/user-1/resumes/test.pdf',
    originalFilename: 'cv.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 100n,
    content: Readable.from([Buffer.from('%PDF-test')]),
  };
}

function activeFileObject(id = FILE_ID): MockFileObject {
  return {
    id,
    storageProvider: 'SEED',
    bucket: 'resumes',
    objectKey: `users/user-1/resumes/${id}.pdf`,
    originalFilename: 'cv.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 100n,
    sha256: 'file-sha256',
    uploadedByUserId: USER_ID,
    status: 'ACTIVE',
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    deletedAt: null,
  };
}

function resume(overrides: Partial<MockResume> = {}): MockResume {
  return {
    id: RESUME_ID,
    publicId: 'resume-1',
    candidateProfileId: CANDIDATE_PROFILE_ID,
    name: 'Backend CV',
    suggestedName: null,
    nameIsCustom: true,
    isDefault: true,
    currentVersionId: VERSION_ID,
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    updatedAt: new Date('2026-08-16T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function resumeVersion(
  overrides: Partial<MockResumeVersion> = {},
): MockResumeVersion {
  return {
    id: VERSION_ID,
    publicId: 'version-1',
    resumeId: RESUME_ID,
    versionNo: 1,
    fileObjectId: FILE_ID,
    createdByUserId: USER_ID,
    createdAt: new Date('2026-08-16T00:00:00.000Z'),
    ...overrides,
  };
}

function createMocks() {
  const tx = {};

  const transaction =
    jest.fn<
      (callback: (client: unknown) => Promise<unknown>) => Promise<unknown>
    >();
  transaction.mockImplementation(async (callback) => callback(tx));

  const storeFile =
    jest.fn<
      (input: unknown) => Promise<{ fileObject: MockFileObject; url?: string }>
    >();
  const deleteFile = jest.fn<(fileObjectId: bigint) => Promise<void>>();
  storeFile.mockImplementation(async () => ({
    fileObject: activeFileObject(),
  }));
  deleteFile.mockImplementation(async () => undefined);

  const lockCandidateProfile =
    jest.fn<(candidateProfileId: bigint, db: unknown) => Promise<boolean>>();
  const lockActiveOwnedByPublicId =
    jest.fn<
      (
        publicId: string,
        candidateProfileId: bigint,
        db: unknown,
      ) => Promise<boolean>
    >();
  const countActiveByCandidateProfileId =
    jest.fn<(candidateProfileId: bigint, db?: unknown) => Promise<number>>();
  const createResume =
    jest.fn<(input: unknown, db?: unknown) => Promise<MockResume>>();
  const setCurrentVersion =
    jest.fn<
      (
        id: bigint,
        currentVersionId: bigint,
        db?: unknown,
      ) => Promise<MockResume>
    >();
  const switchCurrentVersion =
    jest.fn<
      (
        id: bigint,
        currentVersionId: bigint,
        automaticName: string | null,
        db?: unknown,
      ) => Promise<MockResume>
    >();
  const setName =
    jest.fn<
      (
        id: bigint,
        data: { name: string; nameIsCustom: boolean },
        db?: unknown,
      ) => Promise<MockResume>
    >();
  const findOwnedVersionById =
    jest.fn<
      (
        id: bigint,
        resumeId: bigint,
        db?: unknown,
      ) => Promise<(MockResumeVersion & { fileObject: MockFileObject }) | null>
    >();
  findOwnedVersionById.mockImplementation(async () => ({
    ...resumeVersion(),
    fileObject: {
      ...activeFileObject(),
      originalFilename: 'C:\\docs\\Nguyen Van A CV.PDF',
    },
  }));
  const findActiveOwnedByPublicId =
    jest.fn<
      (
        publicId: string,
        candidateProfileId: bigint,
        db?: unknown,
      ) => Promise<MockResume | null>
    >();
  const findMostRecentActive =
    jest.fn<
      (candidateProfileId: bigint, db?: unknown) => Promise<MockResume | null>
    >();
  const clearDefaults =
    jest.fn<
      (candidateProfileId: bigint, db?: unknown) => Promise<{ count: number }>
    >();
  const setDefault =
    jest.fn<(id: bigint, db?: unknown) => Promise<MockResume>>();
  const softDelete =
    jest.fn<(id: bigint, db?: unknown) => Promise<MockResume>>();

  const createVersion =
    jest.fn<(input: unknown, db?: unknown) => Promise<MockResumeVersion>>();
  const getNextVersionNo =
    jest.fn<(resumeId: bigint, db?: unknown) => Promise<number>>();
  const findVersionById =
    jest.fn<(id: bigint, db?: unknown) => Promise<MockResumeVersion | null>>();

  findActiveOwnedByPublicId.mockImplementation(async () => resume());
  findVersionById.mockImplementation(async () => resumeVersion());

  const prisma = { $transaction: transaction } as unknown as PrismaService;
  const fileStorageService = {
    store: storeFile,
    delete: deleteFile,
  } as unknown as FileStorageService;

  const resumesRepository = {
    lockCandidateProfile,
    lockActiveOwnedByPublicId,
    countActiveByCandidateProfileId,
    create: createResume,
    setCurrentVersion,
    switchCurrentVersion,
    setName,
    findActiveOwnedByPublicId,
    findMostRecentActive,
    clearDefaults,
    setDefault,
    softDelete,
  } as unknown as ResumesRepository;

  const resumeVersionsRepository = {
    create: createVersion,
    getNextVersionNo,
    findById: findVersionById,
    findOwnedById: findOwnedVersionById,
  } as unknown as ResumeVersionsRepository;

  const service = new ResumesService(
    prisma,
    fileStorageService,
    resumesRepository,
    resumeVersionsRepository,
  );

  return {
    tx,
    service,
    mocks: {
      transaction,
      storeFile,
      deleteFile,
      lockCandidateProfile,
      lockActiveOwnedByPublicId,
      countActiveByCandidateProfileId,
      createResume,
      setCurrentVersion,
      switchCurrentVersion,
      setName,
      findActiveOwnedByPublicId,
      findMostRecentActive,
      clearDefaults,
      setDefault,
      softDelete,
      createVersion,
      getNextVersionNo,
      findVersionById,
    },
  };
}

describe('ResumesService', () => {
  it('makes the first active resume default', async () => {
    const { tx, service, mocks } = createMocks();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.countActiveByCandidateProfileId.mockImplementation(async () => 0);
    mocks.createResume.mockImplementation(async () =>
      resume({ currentVersionId: null }),
    );
    mocks.createVersion.mockImplementation(async () => resumeVersion());
    mocks.setCurrentVersion.mockImplementation(async () => resume());

    const result = await service.create({
      candidateProfileId: CANDIDATE_PROFILE_ID,
      createdByUserId: USER_ID,
      name: 'Backend CV',
      file: fileInput(),
    });

    expect(mocks.createResume).toHaveBeenCalledWith(
      {
        candidateProfileId: CANDIDATE_PROFILE_ID,
        name: 'Backend CV',
        nameIsCustom: true,
        isDefault: true,
      },
      tx,
    );
    expect(mocks.createVersion).toHaveBeenCalledWith(
      {
        resumeId: RESUME_ID,
        versionNo: 1,
        fileObjectId: FILE_ID,
        createdByUserId: USER_ID,
      },
      tx,
    );
    expect(mocks.setCurrentVersion).toHaveBeenCalledWith(
      RESUME_ID,
      VERSION_ID,
      tx,
    );
    expect(result.resume.currentVersionId).toBe(VERSION_ID);
    expect(result.resume.isDefault).toBe(true);
    expect(result.version.versionNo).toBe(1);
    expect(result.fileObject.id).toBe(FILE_ID);
  });

  it('does not make a later resume default', async () => {
    const { service, mocks } = createMocks();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.countActiveByCandidateProfileId.mockImplementation(async () => 2);
    mocks.createResume.mockImplementation(async () =>
      resume({
        id: RESUME_2_ID,
        publicId: 'resume-2',
        name: 'Frontend CV',
        isDefault: false,
        currentVersionId: null,
      }),
    );
    mocks.createVersion.mockImplementation(async () =>
      resumeVersion({
        id: VERSION_2_ID,
        publicId: 'version-2',
        resumeId: RESUME_2_ID,
      }),
    );
    mocks.setCurrentVersion.mockImplementation(async () =>
      resume({
        id: RESUME_2_ID,
        publicId: 'resume-2',
        name: 'Frontend CV',
        isDefault: false,
        currentVersionId: VERSION_2_ID,
      }),
    );

    const result = await service.create({
      candidateProfileId: CANDIDATE_PROFILE_ID,
      createdByUserId: USER_ID,
      name: 'Frontend CV',
      file: fileInput(),
    });

    expect(mocks.createResume).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateProfileId: CANDIDATE_PROFILE_ID,
        name: 'Frontend CV',
        isDefault: false,
      }),
      expect.anything(),
    );
    expect(result.resume.isDefault).toBe(false);
  });

  it('creates the next version and updates currentVersionId', async () => {
    const { tx, service, mocks } = createMocks();

    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => true);
    mocks.getNextVersionNo.mockImplementation(async () => 3);
    mocks.createVersion.mockImplementation(async () =>
      resumeVersion({
        id: VERSION_3_ID,
        publicId: 'version-3',
        versionNo: 3,
      }),
    );
    mocks.switchCurrentVersion.mockImplementation(async () =>
      resume({
        currentVersionId: VERSION_3_ID,
      }),
    );

    const result = await service.addVersion({
      resumeId: 'resume-1',
      candidateProfileId: CANDIDATE_PROFILE_ID,
      createdByUserId: USER_ID,
      file: fileInput(),
    });

    expect(mocks.lockActiveOwnedByPublicId).toHaveBeenCalledWith(
      'resume-1',
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.getNextVersionNo).toHaveBeenCalledWith(RESUME_ID, tx);
    expect(mocks.createVersion).toHaveBeenCalledWith(
      {
        resumeId: RESUME_ID,
        versionNo: 3,
        fileObjectId: FILE_ID,
        createdByUserId: USER_ID,
      },
      tx,
    );
    expect(mocks.switchCurrentVersion).toHaveBeenCalledWith(
      RESUME_ID,
      VERSION_3_ID,
      null,
      tx,
    );
    expect(result.version.versionNo).toBe(3);
    expect(result.resume.currentVersionId).toBe(VERSION_3_ID);
  });

  it('creates a resume without a name from the uploaded file name', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.countActiveByCandidateProfileId.mockImplementation(async () => 0);
    mocks.createResume.mockImplementation(async () => resume());
    mocks.createVersion.mockImplementation(async () => resumeVersion());
    mocks.setCurrentVersion.mockImplementation(async () => resume());

    await service.create({
      candidateProfileId: CANDIDATE_PROFILE_ID,
      createdByUserId: USER_ID,
      name: '   ',
      file: { ...fileInput(), originalFilename: 'C:\\cv\\ Nguyen  Van A.PDF' },
    });

    expect(mocks.createResume).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Nguyen Van A', nameIsCustom: false }),
      tx,
    );
  });

  it('falls back to a neutral name when the file name is unusable', async () => {
    const { service, mocks } = createMocks();
    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.countActiveByCandidateProfileId.mockImplementation(async () => 0);
    mocks.createResume.mockImplementation(async () => resume());
    mocks.createVersion.mockImplementation(async () => resumeVersion());
    mocks.setCurrentVersion.mockImplementation(async () => resume());

    await service.create({
      candidateProfileId: CANDIDATE_PROFILE_ID,
      createdByUserId: USER_ID,
      file: { ...fileInput(), originalFilename: '.pdf' },
    });

    expect(mocks.createResume).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'CV', nameIsCustom: false }),
      expect.anything(),
    );
  });

  it('switches an automatic name to the new file name and clears the suggestion', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () =>
      resume({ nameIsCustom: false, suggestedName: 'Old Role' }),
    );
    mocks.getNextVersionNo.mockImplementation(async () => 2);
    mocks.createVersion.mockImplementation(async () =>
      resumeVersion({ id: VERSION_2_ID, versionNo: 2 }),
    );
    mocks.switchCurrentVersion.mockImplementation(async () => resume());

    await service.addVersion({
      resumeId: 'resume-1',
      candidateProfileId: CANDIDATE_PROFILE_ID,
      createdByUserId: USER_ID,
      file: { ...fileInput(), originalFilename: 'new-cv.pdf' },
    });

    expect(mocks.switchCurrentVersion).toHaveBeenCalledWith(
      RESUME_ID,
      VERSION_2_ID,
      'new-cv',
      tx,
    );
  });

  it('sets a custom name under the resume row lock', async () => {
    const { tx, service, mocks } = createMocks();
    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => true);
    mocks.setName.mockImplementation(async (_id, data) =>
      resume({ ...data, suggestedName: 'Suggested' }),
    );

    const result = await service.setName(
      'resume-1',
      CANDIDATE_PROFILE_ID,
      '  My   CV ',
    );

    expect(mocks.lockActiveOwnedByPublicId).toHaveBeenCalledWith(
      'resume-1',
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.setName).toHaveBeenCalledWith(
      RESUME_ID,
      { name: 'My CV', nameIsCustom: true },
      tx,
    );
    expect(result.resume.nameIsCustom).toBe(true);
  });

  it('resets to the suggestion, else to the file name, keeping the suggestion', async () => {
    const { service, mocks } = createMocks();
    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => true);
    mocks.setName.mockImplementation(async (_id, data) => resume(data));
    mocks.findActiveOwnedByPublicId.mockImplementation(async () =>
      resume({ suggestedName: 'Frontend Developer' }),
    );
    await service.setName('resume-1', CANDIDATE_PROFILE_ID, null);
    expect(mocks.setName).toHaveBeenLastCalledWith(
      RESUME_ID,
      { name: 'Frontend Developer', nameIsCustom: false },
      expect.anything(),
    );

    mocks.findActiveOwnedByPublicId.mockImplementation(async () => resume());
    await service.setName('resume-1', CANDIDATE_PROFILE_ID, null);
    expect(mocks.setName).toHaveBeenLastCalledWith(
      RESUME_ID,
      { name: 'Nguyen Van A CV', nameIsCustom: false },
      expect.anything(),
    );
  });

  it('rejects an invalid custom name and another owner resume', async () => {
    const { service, mocks } = createMocks();
    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => true);
    await expect(
      service.setName('resume-1', CANDIDATE_PROFILE_ID, 'x'.repeat(121)),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.setName('resume-1', CANDIDATE_PROFILE_ID, '   '),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.setName).not.toHaveBeenCalled();

    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => false);
    await expect(
      service.setName('resume-other', CANDIDATE_PROFILE_ID, 'Name'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cleans up the uploaded file when addVersion ownership check fails', async () => {
    const { service, mocks } = createMocks();

    mocks.lockActiveOwnedByPublicId.mockImplementation(async () => false);

    await expect(
      service.addVersion({
        resumeId: 'resume-other',
        candidateProfileId: CANDIDATE_PROFILE_ID,
        createdByUserId: USER_ID,
        file: fileInput(),
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mocks.deleteFile).toHaveBeenCalledTimes(1);
    expect(mocks.deleteFile).toHaveBeenCalledWith(FILE_ID);
    expect(mocks.getNextVersionNo).not.toHaveBeenCalled();
    expect(mocks.createVersion).not.toHaveBeenCalled();
  });

  it('cleans up the uploaded file when create transaction fails', async () => {
    const { service, mocks } = createMocks();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.countActiveByCandidateProfileId.mockImplementation(async () => 0);
    mocks.createResume.mockImplementation(async () => {
      throw new Error('database failed');
    });

    await expect(
      service.create({
        candidateProfileId: CANDIDATE_PROFILE_ID,
        createdByUserId: USER_ID,
        name: 'Backend CV',
        file: fileInput(),
      }),
    ).rejects.toThrow('database failed');

    expect(mocks.deleteFile).toHaveBeenCalledTimes(1);
    expect(mocks.deleteFile).toHaveBeenCalledWith(FILE_ID);
  });

  it('preserves the original transaction error when cleanup also fails', async () => {
    const { service, mocks } = createMocks();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.countActiveByCandidateProfileId.mockImplementation(async () => 0);
    mocks.createResume.mockImplementation(async () => {
      throw new Error('database failed');
    });
    mocks.deleteFile.mockImplementation(async () => {
      throw new Error('cleanup failed');
    });

    await expect(
      service.create({
        candidateProfileId: CANDIDATE_PROFILE_ID,
        createdByUserId: USER_ID,
        name: 'Backend CV',
        file: fileInput(),
      }),
    ).rejects.toThrow('database failed');

    expect(mocks.deleteFile).toHaveBeenCalledWith(FILE_ID);
  });

  it('clears previous defaults before setting another resume as default', async () => {
    const { tx, service, mocks } = createMocks();
    const target = resume({
      id: RESUME_2_ID,
      publicId: 'resume-2',
      name: 'Frontend CV',
      isDefault: false,
      currentVersionId: VERSION_2_ID,
    });

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () => target);
    mocks.clearDefaults.mockImplementation(async () => ({ count: 1 }));
    mocks.setDefault.mockImplementation(async () => ({
      ...target,
      isDefault: true,
    }));
    mocks.findVersionById.mockImplementation(async () =>
      resumeVersion({
        id: VERSION_2_ID,
        publicId: 'version-2',
        resumeId: RESUME_2_ID,
      }),
    );

    const result = await service.setDefault('resume-2', CANDIDATE_PROFILE_ID);

    expect(mocks.lockCandidateProfile).toHaveBeenCalledWith(
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.findActiveOwnedByPublicId).toHaveBeenCalledWith(
      'resume-2',
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.clearDefaults).toHaveBeenCalledWith(CANDIDATE_PROFILE_ID, tx);
    expect(mocks.setDefault).toHaveBeenCalledWith(RESUME_2_ID, tx);
    expect(result.resume.isDefault).toBe(true);
    expect(result.currentVersion?.id).toBe(VERSION_2_ID);

    const clearOrder = mocks.clearDefaults.mock.invocationCallOrder[0];
    const setOrder = mocks.setDefault.mock.invocationCallOrder[0];

    expect(clearOrder).toBeDefined();
    expect(setOrder).toBeDefined();
    expect(clearOrder!).toBeLessThan(setOrder!);
  });

  it('throws when setting default for a resume not owned by the candidate', async () => {
    const { service, mocks } = createMocks();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () => null);

    await expect(
      service.setDefault('resume-other', CANDIDATE_PROFILE_ID),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mocks.clearDefaults).not.toHaveBeenCalled();
    expect(mocks.setDefault).not.toHaveBeenCalled();
  });

  it('promotes another resume when deleting the current default', async () => {
    const { tx, service, mocks } = createMocks();

    const current = resume();
    const replacement = resume({
      id: RESUME_2_ID,
      publicId: 'resume-2',
      name: 'Frontend CV',
      isDefault: false,
      currentVersionId: VERSION_2_ID,
    });
    const deletedAt = new Date('2026-08-16T01:00:00.000Z');

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () => current);
    mocks.softDelete.mockImplementation(async () => ({
      ...current,
      isDefault: false,
      deletedAt,
    }));
    mocks.findMostRecentActive.mockImplementation(async () => replacement);
    mocks.setDefault.mockImplementation(async () => ({
      ...replacement,
      isDefault: true,
    }));

    const result = await service.delete('resume-1', CANDIDATE_PROFILE_ID);

    expect(mocks.lockCandidateProfile).toHaveBeenCalledWith(
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.findActiveOwnedByPublicId).toHaveBeenCalledWith(
      'resume-1',
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.softDelete).toHaveBeenCalledWith(RESUME_ID, tx);
    expect(mocks.findMostRecentActive).toHaveBeenCalledWith(
      CANDIDATE_PROFILE_ID,
      tx,
    );
    expect(mocks.setDefault).toHaveBeenCalledWith(RESUME_2_ID, tx);
    expect(result.deletedAt).toEqual(deletedAt);
    expect(result.isDefault).toBe(false);
  });

  it('does not promote another resume when deleting a non-default resume', async () => {
    const { service, mocks } = createMocks();

    const target = resume({
      id: RESUME_2_ID,
      publicId: 'resume-2',
      name: 'Frontend CV',
      isDefault: false,
      currentVersionId: VERSION_2_ID,
    });

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () => target);
    mocks.softDelete.mockImplementation(async () => ({
      ...target,
      deletedAt: new Date('2026-08-16T01:00:00.000Z'),
    }));

    await service.delete('resume-2', CANDIDATE_PROFILE_ID);

    expect(mocks.softDelete).toHaveBeenCalled();
    expect(mocks.findMostRecentActive).not.toHaveBeenCalled();
    expect(mocks.setDefault).not.toHaveBeenCalled();
  });

  it('does not promote a replacement when deleting the last default resume', async () => {
    const { service, mocks } = createMocks();

    const current = resume();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () => current);
    mocks.softDelete.mockImplementation(async () => ({
      ...current,
      isDefault: false,
      deletedAt: new Date('2026-08-16T01:00:00.000Z'),
    }));
    mocks.findMostRecentActive.mockImplementation(async () => null);

    await service.delete('resume-1', CANDIDATE_PROFILE_ID);

    expect(mocks.findMostRecentActive).toHaveBeenCalled();
    expect(mocks.setDefault).not.toHaveBeenCalled();
  });

  it('throws when deleting a resume not owned by the candidate', async () => {
    const { service, mocks } = createMocks();

    mocks.lockCandidateProfile.mockImplementation(async () => true);
    mocks.findActiveOwnedByPublicId.mockImplementation(async () => null);

    await expect(
      service.delete('resume-other', CANDIDATE_PROFILE_ID),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mocks.softDelete).not.toHaveBeenCalled();
  });
});
