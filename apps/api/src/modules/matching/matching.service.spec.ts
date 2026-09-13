import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApplicationsService } from '../applications/applications.service';
import { MatchingService } from './matching.service';
import {
  ApplicationMatchRunsRepository,
  type ApplicationMatchRunResult,
} from './repositories/application-match-runs.repository';
import { ApplicationBaselineMatchingService } from './services/application-baseline-matching.service';
import { ApplicationHybridMatchingService } from './services/application-hybrid-matching.service';
import { ApplicationSemanticSkillMatchingService } from './services/application-semantic-skill-matching.service';

const companyId = 'Company00001';
const applicationId = 'Applicat0001';
const matchRunId = 'MatchRun0001';
const internalApplicationId = 2n;
const userId = 4n;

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
  const run = jest.fn(
    async () => ({ id: matchRunId }) as ApplicationMatchRunResult,
  );
  const runSemantic = jest.fn(
    async () => ({ id: matchRunId }) as ApplicationMatchRunResult,
  );
  const runHybrid = jest.fn(
    async () => ({ id: matchRunId }) as ApplicationMatchRunResult,
  );
  const service = new MatchingService(
    { getForRecruiter, getMine } as unknown as ApplicationsService,
    {
      findCurrentByApplicationId,
      findByPublicIdForApplication,
    } as unknown as ApplicationMatchRunsRepository,
    { run } as unknown as ApplicationBaselineMatchingService,
    { run: runHybrid } as unknown as ApplicationHybridMatchingService,
    { run: runSemantic } as unknown as ApplicationSemanticSkillMatchingService,
  );
  return {
    service,
    getForRecruiter,
    getMine,
    findCurrentByApplicationId,
    findByPublicIdForApplication,
    run,
    runHybrid,
    runSemantic,
  };
}

describe('MatchingService', () => {
  it('authorizes company application access before starting a match run', async () => {
    const { service, getForRecruiter, run } = createService();
    await expect(
      service.runForRecruiter(companyId, applicationId, userId),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(getForRecruiter).toHaveBeenCalledWith(
      companyId,
      applicationId,
      userId,
    );
    expect(run).toHaveBeenCalledWith(internalApplicationId);
    expect(getForRecruiter.mock.invocationCallOrder[0]).toBeLessThan(
      run.mock.invocationCallOrder[0],
    );
  });

  it('authorizes company application access before starting a semantic run', async () => {
    const { service, getForRecruiter, runSemantic } = createService();
    await expect(
      service.runSemanticForRecruiter(companyId, applicationId, userId),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(getForRecruiter).toHaveBeenCalledWith(
      companyId,
      applicationId,
      userId,
    );
    expect(runSemantic).toHaveBeenCalledWith(internalApplicationId);
    expect(getForRecruiter.mock.invocationCallOrder[0]).toBeLessThan(
      runSemantic.mock.invocationCallOrder[0],
    );
  });

  it('authorizes company application access before starting a hybrid run', async () => {
    const { service, getForRecruiter, runHybrid } = createService();
    await expect(
      service.runHybridForRecruiter(companyId, applicationId, userId),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(getForRecruiter).toHaveBeenCalledWith(
      companyId,
      applicationId,
      userId,
    );
    expect(runHybrid).toHaveBeenCalledWith(internalApplicationId);
    expect(getForRecruiter.mock.invocationCallOrder[0]).toBeLessThan(
      runHybrid.mock.invocationCallOrder[0],
    );
  });

  it('returns the current match run after recruiter application authorization', async () => {
    const { service, getForRecruiter, findCurrentByApplicationId } =
      createService();
    await expect(
      service.getCurrentForRecruiter(companyId, applicationId, userId),
    ).resolves.toMatchObject({ id: matchRunId });
    expect(getForRecruiter).toHaveBeenCalledWith(
      companyId,
      applicationId,
      userId,
    );
    expect(findCurrentByApplicationId).toHaveBeenCalledWith(
      internalApplicationId,
    );
  });

  it('returns a specific run only within the requested application', async () => {
    const { service, findByPublicIdForApplication } = createService();
    await expect(
      service.getRunForRecruiter(companyId, applicationId, matchRunId, userId),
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

  it('rejects missing current and scoped historical match runs', async () => {
    await expect(
      createService({ current: null }).service.getCurrentForRecruiter(
        companyId,
        applicationId,
        userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      createService({ current: null }).service.getCurrentForCandidate(
        applicationId,
        userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      createService({ run: null }).service.getRunForRecruiter(
        companyId,
        applicationId,
        matchRunId,
        userId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
