import { NotFoundException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, jest } from '@jest/globals';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ApplicationMatchingService } from './application-matching.service';
import { MatchingController } from './matching.controller';
import { MatchingService } from './matching.service';
import type { CvJobInsightsService } from './assessments/cv-job-insights.service';

describe('MatchingController routes', () => {
  it('exposes company-scoped application matching routes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, MatchingController)).toBe(
      'companies/:companyId/applications/:applicationId/matching',
    );
    expect(
      Reflect.getMetadata(PATH_METADATA, MatchingController.prototype.run),
    ).toBe('runs');
    expect(
      Reflect.getMetadata(METHOD_METADATA, MatchingController.prototype.run),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        MatchingController.prototype.runSemantic,
      ),
    ).toBe('semantic-runs');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MatchingController.prototype.runSemantic,
      ),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        MatchingController.prototype.runHybrid,
      ),
    ).toBe('hybrid-runs');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MatchingController.prototype.runHybrid,
      ),
    ).toBe(RequestMethod.POST);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        MatchingController.prototype.getCurrent,
      ),
    ).toBe('current');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MatchingController.prototype.getCurrent,
      ),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(PATH_METADATA, MatchingController.prototype.getRun),
    ).toBe('runs/:matchRunId');
    expect(
      Reflect.getMetadata(METHOD_METADATA, MatchingController.prototype.getRun),
    ).toBe(RequestMethod.GET);
  });
});

describe('MatchingController actor forwarding', () => {
  const actor: AuthenticatedUser = {
    id: 9n,
    publicId: 'Admin0000001',
    sessionId: 10n,
    sessionPublicId: 'Session00001',
    email: 'admin@example.test',
    roles: ['ADMIN'],
  };

  it.each([
    ['run', 'baseline'],
    ['runSemantic', 'semantic'],
    ['runHybrid', 'hybrid'],
  ] as const)(
    'passes admin actor before enqueuing %s',
    async (method, pipeline) => {
      const application = { id: 4n };
      const requireRecruiterApplicationManage = jest.fn(
        async () => application,
      );
      const enqueue = jest.fn(async () => ({
        publicId: 'MatchRun0001',
        status: 'PENDING',
        createdAt: new Date('2026-11-13T00:00:00.000Z'),
      }));
      const controller = new MatchingController(
        { requireRecruiterApplicationManage } as unknown as MatchingService,
        { enqueue } as unknown as ApplicationMatchingService,
      );
      await expect(
        controller[method](actor, 'Company00001', 'Applicat0001'),
      ).resolves.toMatchObject({ pipeline });
      expect(requireRecruiterApplicationManage).toHaveBeenCalledWith(
        'Company00001',
        'Applicat0001',
        actor,
      );
      expect(enqueue).toHaveBeenCalledWith(application, pipeline, {
        userInitiated: true,
      });
      expect(
        requireRecruiterApplicationManage.mock.invocationCallOrder[0],
      ).toBeLessThan(enqueue.mock.invocationCallOrder[0]);
    },
  );

  it.each(['run', 'runSemantic', 'runHybrid'] as const)(
    'does not enqueue %s for a wrong-company application',
    async (method) => {
      const requireRecruiterApplicationManage = jest.fn(async () => {
        throw new NotFoundException('Application not found');
      });
      const enqueue = jest.fn();
      const controller = new MatchingController(
        { requireRecruiterApplicationManage } as unknown as MatchingService,
        { enqueue } as unknown as ApplicationMatchingService,
      );
      await expect(
        controller[method](actor, 'Company00001', 'OtherApp0001'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(requireRecruiterApplicationManage).toHaveBeenCalledWith(
        'Company00001',
        'OtherApp0001',
        actor,
      );
      expect(enqueue).not.toHaveBeenCalled();
    },
  );

  it('forwards admin actor through current and historical run reads', async () => {
    const getCurrentForRecruiter = jest.fn(async () => null);
    const getRunForRecruiter = jest.fn(async () => {
      throw new NotFoundException('Application match run not found');
    });
    const controller = new MatchingController(
      {
        getCurrentForRecruiter,
        getRunForRecruiter,
      } as unknown as MatchingService,
      {} as ApplicationMatchingService,
    );
    await expect(
      controller.getCurrent(actor, 'Company00001', 'Applicat0001'),
    ).resolves.toBeNull();
    await expect(
      controller.getRun(actor, 'Company00001', 'Applicat0001', 'MatchRun0001'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(getCurrentForRecruiter).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      actor,
    );
    expect(getRunForRecruiter).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      'MatchRun0001',
      actor,
    );
  });
});

describe('MatchingController insights', () => {
  const actor: AuthenticatedUser = {
    id: 9n,
    publicId: 'Admin0000001',
    sessionId: 10n,
    sessionPublicId: 'Session00001',
    email: 'admin@example.test',
    roles: ['RECRUITER'],
  };

  it('exposes read and explicit-request routes beside score tracking', () => {
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        MatchingController.prototype.getInsights,
      ),
    ).toBe('insights');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MatchingController.prototype.getInsights,
      ),
    ).toBe(RequestMethod.GET);
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        MatchingController.prototype.requestInsights,
      ),
    ).toBe('insights/requests');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        MatchingController.prototype.requestInsights,
      ),
    ).toBe(RequestMethod.POST);
  });

  it('forwards the actor; reads never request', async () => {
    const insights = {
      getForRecruiter: jest.fn(async () => ({ status: 'NOT_REQUESTED' })),
      requestForRecruiter: jest.fn(async () => ({ status: 'PENDING' })),
    };
    const controller = new MatchingController(
      {} as MatchingService,
      {} as ApplicationMatchingService,
      insights as unknown as CvJobInsightsService,
    );
    await controller.getInsights(actor, 'Company00001', 'Applicat0001');
    expect(insights.getForRecruiter).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      actor,
    );
    expect(insights.requestForRecruiter).not.toHaveBeenCalled();
    await controller.requestInsights(actor, 'Company00001', 'Applicat0001');
    expect(insights.requestForRecruiter).toHaveBeenCalledWith(
      'Company00001',
      'Applicat0001',
      actor,
    );
  });
});
