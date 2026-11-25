import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  RequestMethod,
  ValidationPipe,
  type INestApplication,
  type ExecutionContext,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AdminController } from './admin.controller';
import { AdminCompanyOwnerDto, AdminRecruitersQueryDto } from './admin.dto';
import { AdminService } from './admin.service';

describe('AdminController authorization', () => {
  const routes = [
    ['listEligibleRecruiters', RequestMethod.GET, 'recruiters'],
    ['assignCompanyOwner', RequestMethod.PATCH, 'companies/:companyId/owner'],
    ['retryAiRun', RequestMethod.POST, 'ai-runs/:type/:runId/retry'],
  ] as const;

  function contextFor(
    handler: () => unknown,
    roles?: string[],
  ): ExecutionContext {
    return {
      getHandler: () => handler,
      getClass: () => AdminController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: roles === undefined ? undefined : { roles },
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('requires authentication and the global ADMIN role at controller scope', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdminController)).toBe('admin');
    expect(Reflect.getMetadata(ROLES_KEY, AdminController)).toEqual(['ADMIN']);
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
  });

  it.each(routes)(
    'registers %s with the expected HTTP route',
    (name, method, path) => {
      const handler = AdminController.prototype[name];
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    },
  );

  it.each(routes)('enforces global admin authorization for %s', (name) => {
    const guard = new RolesGuard(new Reflector());
    const handler = AdminController.prototype[name] as () => unknown;

    expect(guard.canActivate(contextFor(handler, ['ADMIN']))).toBe(true);
    expect(guard.canActivate(contextFor(handler, ['ADMIN', 'RECRUITER']))).toBe(
      true,
    );
    for (const roles of [[], ['CANDIDATE'], ['RECRUITER'], ['OWNER']]) {
      expect(() => guard.canActivate(contextFor(handler, roles))).toThrow(
        ForbiddenException,
      );
    }
    expect(() => guard.canActivate(contextFor(handler))).toThrow(
      'Authenticated user is required',
    );
  });

  it('binds the picker query to its validated DTO', () => {
    expect(
      Reflect.getMetadata(
        'design:paramtypes',
        AdminController.prototype,
        'listEligibleRecruiters',
      ),
    ).toEqual([AdminRecruitersQueryDto]);
  });

  it('validates the company path as a public identifier and binds the owner DTO', () => {
    const parameters = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      AdminController,
      'assignCompanyOwner',
    ) as Record<string, { index: number; data?: string; pipes: unknown[] }>;
    const companyParameter = Object.values(parameters).find(
      (parameter) => parameter.data === 'companyId',
    );
    expect(companyParameter).toMatchObject({
      index: 1,
      data: 'companyId',
      pipes: [ParsePublicIdPipe],
    });
    expect(
      Reflect.getMetadata(
        'design:paramtypes',
        AdminController.prototype,
        'assignCompanyOwner',
      )[2],
    ).toBe(AdminCompanyOwnerDto);

    const pipe = new ParsePublicIdPipe();
    expect(pipe.transform('Company00001')).toBe('Company00001');
    for (const value of ['1', 'bad-company-id', null, 123]) {
      expect(() => pipe.transform(value)).toThrow(BadRequestException);
    }
  });

  it('uses the authenticated administrator as actor, not the requested owner', async () => {
    const response = {
      id: 'Company00001',
      ownerUserId: 'Public000002',
      previousOwnerUserIds: [],
      previousOwnerAction: null,
    };
    const service = {
      assignCompanyOwner: jest
        .fn<AdminService['assignCompanyOwner']>()
        .mockResolvedValue(response),
    };
    const controller = new AdminController(service as unknown as AdminService);
    const actor: AuthenticatedUser = {
      id: 17n,
      publicId: 'Public000001',
      sessionId: 3n,
      sessionPublicId: 'Session00001',
      email: 'admin@example.com',
      roles: ['ADMIN'],
    };
    const dto = Object.assign(new AdminCompanyOwnerDto(), {
      newOwnerUserId: 'Public000002',
      expectedOwnerUserIds: [],
      confirmation: 'ASSIGN_OWNER',
      reason: 'Assign company owner',
    });

    await expect(
      controller.assignCompanyOwner(actor, 'Company00001', dto),
    ).resolves.toEqual(response);
    expect(service.assignCompanyOwner).toHaveBeenCalledWith(
      actor.id,
      'Company00001',
      dto,
    );
  });
});

describe('Admin application filter HTTP contract', () => {
  let app: INestApplication;
  const service = {
    listApplications: jest.fn<AdminService['listApplications']>(),
  };

  beforeAll(async () => {
    service.listApplications.mockResolvedValue({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      summary: { all: 0, applied: 0, inProgress: 0, stale: 0 },
      groups: { companies: [], jobs: [], stages: [] },
    });
    const module = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [{ provide: AdminService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    'APPLIED',
    'SCREENING',
    'SHORTLISTED',
    'INTERVIEW',
    'OFFER',
    'HIRED',
    'REJECTED',
    'WITHDRAWN',
  ])(
    'passes validated %s with composed inspection filters',
    async (stageCode) => {
      await request(app.getHttpServer())
        .get('/api/admin/applications')
        .query({
          stageCodes: [stageCode],
          companyIds: ['Company00001'],
          jobIds: ['Job000000001'],
          q: ' Alice ',
          page: '2',
          limit: '50',
          idleDays: '14',
          staleOnly: 'true',
        })
        .expect(200);
      expect(service.listApplications).toHaveBeenLastCalledWith(
        expect.objectContaining({
          stageCodes: [stageCode],
          companyIds: ['Company00001'],
          jobIds: ['Job000000001'],
          q: 'Alice',
          page: 2,
          limit: 50,
          idleDays: 14,
          staleOnly: true,
        }),
      );
    },
  );

  it.each([
    { stageCodes: ['UNKNOWN'] },
    { stageCodes: ['Stage0000001'] },
    { stageId: 'Stage0000001' },
    { companyId: 'Company00001' },
    { jobId: 'Job000000001' },
    { stageCode: 'APPLIED' },
    { staleOnly: 'yes' },
    { idleDays: 91 },
    { limit: 10 },
    { sortBy: 'MATCH_SCORE' },
  ])(
    'rejects invalid and obsolete filter %j before the service',
    async (query) => {
      service.listApplications.mockClear();
      await request(app.getHttpServer())
        .get('/api/admin/applications')
        .query(query)
        .expect(400);
      expect(service.listApplications).not.toHaveBeenCalled();
    },
  );
});
