import { UnauthorizedException } from '@nestjs/common';
import type { RealtimeServerFrame } from '@hiresense/types';
import type {
  RealtimeBusMessage,
  RealtimeBusStatus,
  RealtimeConnection,
} from '../realtime.types';
import {
  REALTIME_MAX_PENDING,
  RealtimeHub,
  type RealtimePrincipal,
} from './realtime-hub';

class FakeBus {
  handler?: (m: RealtimeBusMessage) => void;
  listener?: (s: RealtimeBusStatus) => void;
  publish = jest.fn();
  subscribe = jest.fn(async (h: (m: RealtimeBusMessage) => void) => {
    this.handler = h;
    return async () => undefined;
  });
  onStatus = (l: (s: RealtimeBusStatus) => void) => {
    this.listener = l;
    return () => undefined;
  };
  status(s: RealtimeBusStatus) {
    this.listener?.(s);
  }
  emit(message: Omit<RealtimeBusMessage, 'id' | 'occurredAt'>, id = 'evt-1') {
    this.handler?.({ ...message, id, occurredAt: '2026-01-01T00:00:00.000Z' });
  }
}

function fakeConnection(id: string) {
  const frames: RealtimeServerFrame[] = [];
  const closes: { code: number; reason: string }[] = [];
  const connection: RealtimeConnection = {
    id,
    send: (frame) => {
      frames.push(frame);
      return true;
    },
    close: (code, reason) => void closes.push({ code, reason }),
  };
  return { connection, frames, closes };
}

const user = (publicId: string, session: string, roles = ['CANDIDATE']) =>
  ({
    kind: 'user' as const,
    user: {
      id: 1n,
      publicId,
      sessionId: 1n,
      sessionPublicId: session,
      email: 'x@example.com',
      roles,
    },
    accessExpiresAt: new Date(Date.now() + 600_000),
  }) as RealtimePrincipal;

async function setup(options?: {
  canSubscribe?: (topic: string, userId: string) => boolean | Error;
  canReceive?: (topic: string, userId: string) => boolean;
  sessionValid?: () => boolean | Error;
  limits?: { conn?: number; subs?: number };
}) {
  const bus = new FakeBus();
  const sessionCheck = options?.sessionValid ?? (() => true);
  const policy = {
    canSubscribe: jest.fn(
      async (actor: { publicId: string }, topic: string) => {
        const r = options?.canSubscribe?.(topic, actor.publicId) ?? true;
        if (r instanceof Error) throw r;
        return r;
      },
    ),
    canReceive: jest.fn(async (actor: { publicId: string }, topic: string) =>
      options?.canReceive ? options.canReceive(topic, actor.publicId) : true,
    ),
  };
  const authenticator = {
    authenticateSession: jest.fn(async (sessionId: string, userId: string) => {
      const r = sessionCheck();
      if (r instanceof Error) throw r;
      if (!r) throw new UnauthorizedException();
      return {
        id: 1n,
        publicId: userId,
        sessionId: 1n,
        sessionPublicId: sessionId,
        email: 'x@example.com',
        roles: ['CANDIDATE'],
      };
    }),
  };
  const routing = {
    findUserVerification: jest.fn(async () => ({
      verified: false,
      active: true,
    })),
  };
  const metrics = {
    setRealtimeConnections: jest.fn(),
    observeRealtimeEvent: jest.fn(),
    observeRealtimeDenied: jest.fn(),
  };
  const config = {
    get: (key: string) =>
      key === 'realtime.enabled'
        ? true
        : key === 'realtime.maxConnectionsPerSession'
          ? (options?.limits?.conn ?? 8)
          : (options?.limits?.subs ?? 64),
  };
  const hub = new RealtimeHub(
    bus as never,
    config as never,
    policy as never,
    authenticator as never,
    routing as never,
    metrics as never,
  );
  await hub.onModuleInit();
  bus.status('ready');
  return { hub, bus, policy, authenticator, routing, metrics };
}

async function connect(
  hub: RealtimeHub,
  id: string,
  principal: RealtimePrincipal,
  topics: string[] = [],
) {
  const c = fakeConnection(id);
  expect(hub.attach(c.connection, principal)).toBe(true);
  if (topics.length > 0)
    await hub.handleFrame(id, {
      v: 1,
      type: 'subscribe',
      requestId: 'r1',
      topics: topics as never,
    });
  return c;
}

const invalidates = (frames: RealtimeServerFrame[]) =>
  frames.filter((f) => f.type === 'invalidate');

describe('RealtimeHub', () => {
  let hub: RealtimeHub | undefined;
  afterEach(async () => {
    await hub?.onModuleDestroy();
    hub = undefined;
  });

  it('sends ready only when the bus is ready, otherwise unavailable and 1013', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    ctx.bus.status('down');
    const down = fakeConnection('c0');
    hub.attach(down.connection, user('user-A-pub01', 'sess-A-pub01'));
    expect(down.frames.map((f) => f.type)).toEqual(['unavailable']);
    expect(down.closes[0]?.code).toBe(1013);
    ctx.bus.status('ready');
    const up = await connect(hub, 'c1', user('user-A-pub01', 'sess-A-pub01'));
    expect(up.frames[0]).toMatchObject({ type: 'ready', heartbeatMs: 25000 });
  });

  it('degrades live connections when the bus subscription is lost', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const c = await connect(hub, 'c1', user('user-A-pub01', 'sess-A-pub01'));
    ctx.bus.status('down');
    expect(c.frames.at(-1)).toEqual({ v: 1, type: 'unavailable' });
    expect(c.closes[0]?.code).toBe(1013);
  });

  it('delivers application events only to subscribers of that application', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'application:appAAAAAAAAA',
    ]);
    const b = await connect(hub, 'b', user('user-B-pub01', 'sess-B-pub01'), [
      'application:appBBBBBBBBB',
    ]);
    ctx.bus.emit({
      resource: 'matching',
      entityId: 'appAAAAAAAAA',
      audience: {
        kind: 'application',
        applicationId: 'appAAAAAAAAA',
        companyId: 'companyAAAAA',
        candidateUserId: 'user-A-pub01',
      },
    });
    await hub.flush();
    expect(invalidates(a.frames)).toEqual([
      expect.objectContaining({
        topic: 'application:appAAAAAAAAA',
        resource: 'matching',
        entityId: 'appAAAAAAAAA',
      }),
    ]);
    expect(invalidates(b.frames)).toHaveLength(0);
  });

  it('keeps audience routing metadata out of public frames', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'me',
    ]);
    ctx.bus.emit({
      resource: 'notifications',
      audience: { kind: 'user', userId: 'user-A-pub01' },
    });
    await hub.flush();
    const frame = invalidates(a.frames)[0] as Record<string, unknown>;
    expect(Object.keys(frame).sort()).toEqual([
      'id',
      'occurredAt',
      'resource',
      'topic',
      'type',
      'v',
    ]);
  });

  it('coalesces repeated events for the same scope into one frame', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'me',
    ]);
    for (let i = 0; i < 5; i += 1)
      ctx.bus.emit(
        {
          resource: 'notifications',
          audience: { kind: 'user', userId: 'user-A-pub01' },
        },
        `e${i}`,
      );
    await hub.flush();
    expect(invalidates(a.frames)).toHaveLength(1);
  });

  it('withdraws a topic and sends no event once the policy denies it (membership removed)', async () => {
    let allowed = true;
    const ctx = await setup({ canReceive: () => allowed });
    hub = ctx.hub;
    const a = await connect(
      hub,
      'a',
      user('rec-A-pubid01', 'sess-A-pub01', ['RECRUITER']),
      ['job:jobAAAAAAAAA'],
    );
    allowed = false;
    ctx.bus.emit({
      resource: 'job-intelligence',
      entityId: 'jobAAAAAAAAA',
      audience: {
        kind: 'job',
        jobId: 'jobAAAAAAAAA',
        companyId: 'companyAAAAA',
      },
    });
    await hub.flush();
    expect(invalidates(a.frames)).toHaveLength(0);
    expect(a.frames.at(-1)).toEqual({
      v: 1,
      type: 'denied',
      topics: ['job:jobAAAAAAAAA'],
      code: 'FORBIDDEN',
    });
    ctx.bus.emit(
      {
        resource: 'job-intelligence',
        entityId: 'jobAAAAAAAAA',
        audience: {
          kind: 'job',
          jobId: 'jobAAAAAAAAA',
          companyId: 'companyAAAAA',
        },
      },
      'evt-2',
    );
    await hub.flush();
    expect(invalidates(a.frames)).toHaveLength(0);
  });

  it('re-checks company access per event for recruiter:applications', async () => {
    const ctx = await setup({
      canReceive: (topic) => topic !== 'recruiter:applications',
    });
    hub = ctx.hub;
    const a = await connect(
      hub,
      'a',
      user('rec-A-pubid01', 'sess-A-pub01', ['RECRUITER']),
      ['recruiter:applications'],
    );
    ctx.bus.emit({
      resource: 'applications',
      audience: {
        kind: 'application',
        applicationId: 'appBBBBBBBBB',
        companyId: 'companyBBBBB',
        candidateUserId: 'user-B-pub01',
      },
    });
    await hub.flush();
    expect(invalidates(a.frames)).toHaveLength(0);
    // other companies' events do not remove the subscription itself
    expect(a.frames.some((f) => f.type === 'denied')).toBe(false);
  });

  it('closes with session-invalidated when the session was revoked before delivery', async () => {
    let valid = true;
    const ctx = await setup({ sessionValid: () => valid });
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'me',
    ]);
    valid = false;
    ctx.bus.emit({
      resource: 'notifications',
      audience: { kind: 'user', userId: 'user-A-pub01' },
    });
    await hub.flush();
    expect(invalidates(a.frames)).toHaveLength(0);
    expect(a.frames.at(-1)).toEqual({ v: 1, type: 'session-invalidated' });
    expect(a.closes[0]?.code).toBe(4403);
  });

  it('treats a database failure as unavailable, not as logout', async () => {
    let result: boolean | Error = true;
    const ctx = await setup({ sessionValid: () => result });
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'me',
    ]);
    result = new Error('db down');
    ctx.bus.emit({
      resource: 'notifications',
      audience: { kind: 'user', userId: 'user-A-pub01' },
    });
    await hub.flush();
    expect(a.frames.some((f) => f.type === 'session-invalidated')).toBe(false);
    expect(a.frames.at(-1)).toEqual({ v: 1, type: 'unavailable' });
    expect(a.closes[0]?.code).toBe(1013);
  });

  it('closes every connection of a revoked session immediately', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const a1 = await connect(hub, 'a1', user('user-A-pub01', 'sess-A-pub01'));
    const a2 = await connect(hub, 'a2', user('user-A-pub01', 'sess-A-pub01'));
    const other = await connect(hub, 'o', user('user-A-pub01', 'sess-Z-pub01'));
    ctx.bus.emit({
      resource: 'access',
      audience: { kind: 'session', sessionId: 'sess-A-pub01' },
    });
    expect(a1.closes[0]?.code).toBe(4403);
    expect(a2.closes[0]?.code).toBe(4403);
    expect(other.closes).toHaveLength(0);
  });

  it('reauthenticates when the access token has expired', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const principal = user('user-A-pub01', 'sess-A-pub01');
    (principal as { accessExpiresAt: Date }).accessExpiresAt = new Date(
      Date.now() + 5,
    );
    const a = await connect(hub, 'a', principal, ['me']);
    await new Promise((r) => setTimeout(r, 15));
    ctx.bus.emit({
      resource: 'access',
      audience: { kind: 'user', userId: 'user-A-pub01' },
    });
    await new Promise((r) => setTimeout(r, 5));
    expect(a.frames.some((f) => f.type === 'reauthenticate')).toBe(true);
    expect(a.closes[0]?.code).toBe(4401);
  });

  it('enforces per-connection subscription and per-session connection limits', async () => {
    const ctx = await setup({ limits: { conn: 1, subs: 1 } });
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'me',
      'recruiter:applications',
    ]);
    expect(a.frames).toContainEqual({
      v: 1,
      type: 'denied',
      requestId: 'r1',
      topics: ['recruiter:applications'],
      code: 'LIMIT_EXCEEDED',
    });
    const second = fakeConnection('b');
    expect(
      hub.attach(second.connection, user('user-A-pub01', 'sess-A-pub01')),
    ).toBe(false);
  });

  it('closes with 1013 on pending-queue overflow instead of dropping silently', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const a = await connect(hub, 'a', user('user-A-pub01', 'sess-A-pub01'), [
      'me',
    ]);
    for (let i = 0; i <= REALTIME_MAX_PENDING; i += 1)
      ctx.bus.emit(
        {
          resource: 'applications',
          entityId: `entity-${i}`,
          audience: { kind: 'user', userId: 'user-A-pub01' },
        },
        `e${i}`,
      );
    expect(a.closes[0]?.code).toBe(1013);
    expect(ctx.metrics.observeRealtimeEvent).toHaveBeenCalledWith(
      'applications',
      'overflow',
    );
  });

  it('only lets verification principals receive email-verified, never topics', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    const w = fakeConnection('w');
    hub.attach(w.connection, {
      kind: 'verification',
      userPublicId: 'user-A-pub01',
      capabilityExpiresAt: new Date(Date.now() + 60_000),
    });
    await hub.handleFrame('w', {
      v: 1,
      type: 'subscribe',
      requestId: 'r',
      topics: ['me'],
    });
    expect(w.frames).toContainEqual({
      v: 1,
      type: 'denied',
      requestId: 'r',
      topics: ['me'],
      code: 'FORBIDDEN',
    });
    ctx.bus.emit({
      resource: 'notifications',
      audience: { kind: 'user', userId: 'user-A-pub01' },
    });
    await hub.flush();
    expect(invalidates(w.frames)).toHaveLength(0);
    ctx.bus.emit({
      resource: 'account',
      audience: { kind: 'verification', userId: 'user-A-pub01' },
    });
    expect(w.frames.at(-1)).toEqual({ v: 1, type: 'email-verified' });
    expect(w.closes[0]?.code).toBe(1000);
  });

  it('completes immediately when the user verified before the socket connected', async () => {
    const ctx = await setup();
    hub = ctx.hub;
    ctx.routing.findUserVerification.mockResolvedValue({
      verified: true,
      active: true,
    });
    const w = fakeConnection('w');
    hub.attach(w.connection, {
      kind: 'verification',
      userPublicId: 'user-A-pub01',
      capabilityExpiresAt: new Date(Date.now() + 60_000),
    });
    await new Promise((r) => setImmediate(r));
    expect(w.frames.map((f) => f.type)).toEqual(['ready', 'email-verified']);
  });
});
