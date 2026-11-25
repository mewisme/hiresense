import { DomainRealtimePublisher } from './domain-realtime.publisher';

const route = (n: number) => ({
  applicationId: `app-${n}`,
  companyId: 'company-1',
  candidateUserId: 'user-1',
});

describe('DomainRealtimePublisher', () => {
  it('hints the owner, every application using the resume version and admins', async () => {
    const publish = jest.fn(async () => undefined);
    const routing = {
      findResumeParseRunOwner: jest.fn(async () => ({
        resumeVersionId: 9n,
        resumePublicId: 'resume-pub1',
        userPublicId: 'user-1',
      })),
      findApplicationRoutesByResumeVersion: jest
        .fn()
        .mockResolvedValueOnce({ routes: [route(1), route(2)], next: 2n })
        .mockResolvedValueOnce({ routes: [route(3)] }),
    };
    await new DomainRealtimePublisher(
      { publish },
      routing as never,
    ).resumeParseChanged('run-1');
    expect(
      routing.findApplicationRoutesByResumeVersion,
    ).toHaveBeenNthCalledWith(2, 9n, 2n);
    const calls = publish.mock.calls as unknown as [
      { resource: string; entityId?: string; audience: { kind: string } },
    ][];
    expect(
      calls.map(([p]) => [p.audience.kind, p.resource, p.entityId]),
    ).toEqual([
      ['user', 'resume-analysis', 'resume-pub1'],
      ['application', 'resume-analysis', 'app-1'],
      ['application', 'resume-analysis', 'app-2'],
      ['application', 'resume-analysis', 'app-3'],
      ['admin', 'ai-runs', undefined],
    ]);
  });

  it('never throws when routing or publishing fails', async () => {
    const routing = {
      findApplicationRoute: jest.fn(async () => {
        throw new Error('db down');
      }),
    };
    const publisher = new DomainRealtimePublisher(
      {
        publish: jest.fn(async () => {
          throw new Error('valkey down');
        }),
      },
      routing as never,
    );
    await expect(
      publisher.applicationChanged('app-1', 'applications'),
    ).resolves.toBeUndefined();
    await expect(publisher.adminChanged('ai-runs')).resolves.toBeUndefined();
  });

  it('skips entity hints for deleted entities but still notifies admins', async () => {
    const publish = jest.fn(async () => undefined);
    const routing = { findJobIntelligenceRunRoute: jest.fn(async () => null) };
    await new DomainRealtimePublisher(
      { publish },
      routing as never,
    ).jobIntelligenceChanged('gone');
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'ai-runs' }),
    );
  });
});
