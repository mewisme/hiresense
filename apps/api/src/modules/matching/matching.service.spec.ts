import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApplicationsService } from '../applications/applications.service';
import type { CompanyActor } from '../companies/company-access.service';
import { MatchingService } from './matching.service';
import {
  ApplicationMatchRunsRepository,
  type ApplicationMatchRunResult,
} from './repositories/application-match-runs.repository';

const companyId = 'Company00001';
const applicationId = 'Applicat0001';
const matchRunId = 'MatchRun0001';
const internalApplicationId = 2n;
const userId = 4n;
const recruiter: CompanyActor = { id: userId, roles: ['RECRUITER'] };
const admin: CompanyActor = { id: 5n, roles: ['ADMIN'] };

function createService(
  options: {
    current?: ApplicationMatchRunResult | null;
    run?: ApplicationMatchRunResult | null;
  } = {},
) {
  const getForRecruiter = jest.fn(async () => ({
    application: { id: internalApplicationId },
    history: [],
  }));
  const getForRecruiterManage = jest.fn(async (..._args: unknown[]) => ({
    id: internalApplicationId,
  }));
  const getMine = jest.fn(async () => ({
    application: { id: internalApplicationId },
    history: [],
  }));
  const findCurrentByApplicationId = jest.fn(async () =>
    options.current === undefined
      ? ({ id: matchRunId } as ApplicationMatchRunResult)
      : options.current,
  );
  const findByPublicIdForApplication = jest.fn(async () =>
    options.run === undefined
      ? ({ id: matchRunId } as ApplicationMatchRunResult)
      : options.run,
  );
  const service = new MatchingService(
    {
      getForRecruiter,
      getForRecruiterManage,
      getMine,
    } as unknown as ApplicationsService,
    {
      findCurrentByApplicationId,
      findByPublicIdForApplication,
    } as unknown as ApplicationMatchRunsRepository,
  );
  return {
    service,
    getForRecruiter,
    getForRecruiterManage,
    getMine,
    findCurrentByApplicationId,
    findByPublicIdForApplication,
  };
}

describe('MatchingService', () => {
  it('returns the current match run after recruiter application authorization', async () => {
    const { service, getForRecruiter, findCurrentByApplicationId } =
      createService();
    await expect(
      service.getCurrentForRecruiter(companyId, applicationId, recruiter),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(getForRecruiter).toHaveBeenCalledWith(
      companyId,
      applicationId,
      recruiter,
    );
    expect(findCurrentByApplicationId).toHaveBeenCalledWith(
      internalApplicationId,
    );
  });

  it('returns a specific run only within the requested application', async () => {
    const { service, findByPublicIdForApplication } = createService();
    await expect(
      service.getRunForRecruiter(
        companyId,
        applicationId,
        matchRunId,
        recruiter,
      ),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(findByPublicIdForApplication).toHaveBeenCalledWith(
      matchRunId,
      internalApplicationId,
    );
  });

  it('returns the current match run after candidate application ownership authorization', async () => {
    const { service, getMine, findCurrentByApplicationId } = createService();
    await expect(
      service.getCurrentForCandidate(applicationId, userId),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(getMine).toHaveBeenCalledWith(applicationId, userId);
    expect(findCurrentByApplicationId).toHaveBeenCalledWith(
      internalApplicationId,
    );
  });

  it('returns null when current match run is missing', async () => {
    await expect(
      createService({ current: null }).service.getCurrentForRecruiter(
        companyId,
        applicationId,
        recruiter,
      ),
    ).resolves.toBeNull();
    await expect(
      createService({ current: null }).service.getCurrentForCandidate(
        applicationId,
        userId,
      ),
    ).resolves.toBeNull();
  });

  it('rejects scoped historical match runs when missing', async () => {
    await expect(
      createService({ run: null }).service.getRunForRecruiter(
        companyId,
        applicationId,
        matchRunId,
        recruiter,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([recruiter, admin])(
    'forwards actor $id through every recruiter access path',
    async (actor) => {
      const { service, getForRecruiter, getMine } = createService();
      await service.requireRecruiterApplicationAccess(
        companyId,
        applicationId,
        actor,
      );
      await service.getCurrentForRecruiter(companyId, applicationId, actor);
      await service.getRunForRecruiter(
        companyId,
        applicationId,
        matchRunId,
        actor,
      );
      expect(getForRecruiter).toHaveBeenCalledTimes(3);
      for (const call of getForRecruiter.mock.calls) {
        expect(call).toEqual([companyId, applicationId, actor]);
      }
      expect(getMine).not.toHaveBeenCalled();
    },
  );

  it.each([recruiter, admin])(
    'does not start or read runs after application access fails for actor $id',
    async (actor) => {
      const {
        service,
        getForRecruiter,
        findCurrentByApplicationId,
        findByPublicIdForApplication,
      } = createService();
      getForRecruiter.mockRejectedValue(
        new NotFoundException('Application not found'),
      );
      const operations = [
        () =>
          service.requireRecruiterApplicationAccess(
            companyId,
            applicationId,
            actor,
          ),
        () => service.getCurrentForRecruiter(companyId, applicationId, actor),
        () =>
          service.getRunForRecruiter(
            companyId,
            applicationId,
            matchRunId,
            actor,
          ),
      ];
      for (const operation of operations) {
        await expect(operation()).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(findCurrentByApplicationId).not.toHaveBeenCalled();
      expect(findByPublicIdForApplication).not.toHaveBeenCalled();
    },
  );

  it('uses the manage lookup for run mutations and never the view lookup', async () => {
    const { service, getForRecruiter, getForRecruiterManage } = createService();
    await expect(
      service.requireRecruiterApplicationManage(
        companyId,
        applicationId,
        recruiter,
      ),
    ).resolves.toEqual({ id: internalApplicationId });
    expect(getForRecruiterManage).toHaveBeenCalledWith(
      companyId,
      applicationId,
      recruiter,
    );
    expect(getForRecruiter).not.toHaveBeenCalled();
    getForRecruiterManage.mockRejectedValueOnce(new ForbiddenException());
    await expect(
      service.requireRecruiterApplicationManage(
        companyId,
        applicationId,
        recruiter,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps the view lookup for reads', async () => {
    const { service, getForRecruiter } = createService();
    await service.requireRecruiterApplicationAccess(
      companyId,
      applicationId,
      recruiter,
    );
    expect(getForRecruiter).toHaveBeenCalledWith(
      companyId,
      applicationId,
      recruiter,
    );
  });

  it('does not apply system admin company access to candidate ownership', async () => {
    const { service, getMine, getForRecruiter, findCurrentByApplicationId } =
      createService();
    getMine.mockRejectedValueOnce(
      new NotFoundException('Application not found'),
    );
    await expect(
      service.getCurrentForCandidate(applicationId, admin.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(getMine).toHaveBeenCalledWith(applicationId, admin.id);
    expect(getForRecruiter).not.toHaveBeenCalled();
    expect(findCurrentByApplicationId).not.toHaveBeenCalled();
  });
});
