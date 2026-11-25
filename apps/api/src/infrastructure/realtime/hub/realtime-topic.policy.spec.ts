import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RealtimeTopicPolicy } from './realtime-topic.policy';

const actor = (roles: string[], publicId = 'cand-A-pubid', id = 1n) =>
  ({ id, publicId, roles }) as never;

function build(options: {
  application?: { candidateUserId: string; companyId: string } | null;
  job?: { jobId: string; companyId: string } | null;
  access?: (companyId: string, roles: readonly string[]) => void;
}) {
  const routing = {
    findApplicationRoute: jest.fn(async () =>
      options.application
        ? { applicationId: 'app-pubid-01', ...options.application }
        : null,
    ),
    findJobRoute: jest.fn(async () => options.job ?? null),
  };
  const companyAccess = {
    requireCompanyAccess: jest.fn(
      async (_actor: unknown, companyId: string, roles: readonly string[]) => {
        options.access?.(companyId, roles);
      },
    ),
  };
  return {
    policy: new RealtimeTopicPolicy(routing as never, companyAccess as never),
    companyAccess,
  };
}

describe('RealtimeTopicPolicy', () => {
  it('lets a candidate watch only their own application', async () => {
    const own = build({
      application: {
        candidateUserId: 'cand-A-pubid',
        companyId: 'company-1xx',
      },
    });
    await expect(
      own.policy.canSubscribe(actor(['CANDIDATE']), 'application:app-pubid-01'),
    ).resolves.toBe(true);
    const foreign = build({
      application: {
        candidateUserId: 'cand-B-pubid',
        companyId: 'company-1xx',
      },
    });
    await expect(
      foreign.policy.canSubscribe(
        actor(['CANDIDATE']),
        'application:app-pubid-01',
      ),
    ).resolves.toBe(false);
    expect(foreign.companyAccess.requireCompanyAccess).not.toHaveBeenCalled();
  });

  it('denies missing applications the same way as foreign ones', async () => {
    const { policy } = build({ application: null });
    await expect(
      policy.canSubscribe(actor(['CANDIDATE']), 'application:app-pubid-01'),
    ).resolves.toBe(false);
  });

  it('requires company membership for recruiters and treats REST 403/404 as denial', async () => {
    const denied = build({
      application: {
        candidateUserId: 'cand-B-pubid',
        companyId: 'company-1xx',
      },
      access: () => {
        throw new ForbiddenException();
      },
    });
    await expect(
      denied.policy.canSubscribe(
        actor(['RECRUITER'], 'rec-pubid-01'),
        'application:app-pubid-01',
      ),
    ).resolves.toBe(false);
    const missing = build({
      job: { jobId: 'job-pubid-001', companyId: 'company-1xx' },
      access: () => {
        throw new NotFoundException();
      },
    });
    await expect(
      missing.policy.canSubscribe(actor(['RECRUITER']), 'job:job-pubid-001'),
    ).resolves.toBe(false);
  });

  it('uses management-only roles for job intelligence so REVIEWER is excluded', async () => {
    const { policy, companyAccess } = build({
      job: { jobId: 'job-pubid-001', companyId: 'company-1xx' },
    });
    await policy.canSubscribe(actor(['RECRUITER']), 'job:job-pubid-001');
    expect(companyAccess.requireCompanyAccess).toHaveBeenCalledWith(
      expect.anything(),
      'company-1xx',
      ['OWNER', 'ADMIN', 'RECRUITER'],
    );
  });

  it('never grants recruiter or admin topics to a plain candidate', async () => {
    const { policy } = build({});
    const candidate = actor(['CANDIDATE']);
    await expect(
      policy.canSubscribe(candidate, 'recruiter:applications'),
    ).resolves.toBe(false);
    await expect(policy.canSubscribe(candidate, 'admin:ai-runs')).resolves.toBe(
      false,
    );
    await expect(
      policy.canSubscribe(candidate, 'job:job-pubid-001'),
    ).resolves.toBe(false);
    await expect(policy.canSubscribe(candidate, 'me')).resolves.toBe(true);
  });

  it('re-checks the event company for recruiter:applications and denies other companies', async () => {
    const { policy } = build({
      access: (companyId) => {
        if (companyId === 'company-B-xx') throw new ForbiddenException();
      },
    });
    const recruiter = actor(['RECRUITER'], 'rec-pubid-01');
    const event = (companyId: string) => ({
      kind: 'application' as const,
      applicationId: 'app-pubid-01',
      companyId,
      candidateUserId: 'cand-A-pubid',
    });
    await expect(
      policy.canReceive(
        recruiter,
        'recruiter:applications',
        event('company-A-xx'),
      ),
    ).resolves.toBe(true);
    await expect(
      policy.canReceive(
        recruiter,
        'recruiter:applications',
        event('company-B-xx'),
      ),
    ).resolves.toBe(false);
  });

  it('propagates infrastructure failures instead of treating them as denial', async () => {
    const { policy } = build({
      application: { candidateUserId: 'x', companyId: 'company-1xx' },
      access: () => {
        throw new Error('db down');
      },
    });
    await expect(
      policy.canSubscribe(actor(['RECRUITER']), 'application:app-pubid-01'),
    ).rejects.toThrow('db down');
  });
});
