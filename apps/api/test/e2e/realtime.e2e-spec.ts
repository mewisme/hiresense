import type { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import type {
  RealtimeClientFrame,
  RealtimeServerFrame,
} from '@hiresense/types';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Redis } from 'ioredis';
import request from 'supertest';
import { WebSocket } from 'ws';
import { parseValkeyUrl } from '../../src/config/queue.config';
import { RealtimeTopicPolicy } from '../../src/infrastructure/realtime/hub/realtime-topic.policy';
import { RealtimeHub } from '../../src/infrastructure/realtime/hub/realtime-hub';
import { RealtimeController } from '../../src/infrastructure/realtime/realtime.controller';
import { RealtimeCoreModule } from '../../src/infrastructure/realtime/realtime-core.module';
import { RealtimeRoutingRepository } from '../../src/infrastructure/realtime/realtime-routing.repository';
import { RealtimeTicketService } from '../../src/infrastructure/realtime/realtime-ticket.service';
import { WsServerService } from '../../src/infrastructure/realtime/transports/ws-server.service';
import { MetricsService } from '../../src/infrastructure/metrics/metrics.service';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../src/modules/auth/guards/roles.guard';
import { SessionAuthenticatorService } from '../../src/modules/auth/services/session-authenticator.service';
import { VerificationWaitService } from '../../src/modules/auth/services/verification-wait.service';
import { CompanyAccessService } from '../../src/modules/companies/company-access.service';

const VALKEY_URL = process.env.HIRESENSE_REALTIME_TEST_VALKEY_URL;
const ORIGIN = 'http://localhost:3000';
const APP_A = 'appAAAAAAAAA';
const APP_B = 'appBBBBBBBBB';

function loopback(url: string): boolean {
  const host = new URL(url.replace(/^valkeys?:/, 'redis:')).hostname;
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
}

const describeIfValkey =
  VALKEY_URL && loopback(VALKEY_URL) ? describe : describe.skip;

if (VALKEY_URL && !loopback(VALKEY_URL))
  throw new Error('HIRESENSE_REALTIME_TEST_VALKEY_URL must be loopback');

const users: Record<
  string,
  { id: bigint; publicId: string; sessionPublicId: string }
> = {
  candA: { id: 1n, publicId: 'candA-public', sessionPublicId: 'sessA-public' },
  candB: { id: 2n, publicId: 'candB-public', sessionPublicId: 'sessB-public' },
};

interface Harness {
  app: INestApplication;
  port: number;
  hub: RealtimeHub;
}

describeIfValkey('realtime cross-process delivery', () => {
  const prefix = `hiresense-realtime-test-${randomUUID()}`;
  const verifiedUsers = new Set<string>();
  const harnesses: Harness[] = [];
  const sockets: WebSocket[] = [];
  let admin: Redis;
  let verificationWait: VerificationWaitService;

  const authenticator = {
    authenticateAccessToken: async (token: string) => {
      const key = token.replace('Bearer-', '');
      const user = users[key];
      if (!user) throw new Error('unauthorized');
      return {
        user: {
          ...user,
          sessionId: 1n,
          email: 'x@example.com',
          roles: ['CANDIDATE'],
        },
        accessExpiresAt: new Date(Date.now() + 600_000),
        sessionExpiresAt: new Date(Date.now() + 600_000),
      };
    },
    authenticateSession: async (sessionId: string, userId: string) => {
      const user = Object.values(users).find(
        (u) => u.sessionPublicId === sessionId && u.publicId === userId,
      );
      if (!user) {
        const { UnauthorizedException } = await import('@nestjs/common');
        throw new UnauthorizedException();
      }
      return {
        ...user,
        sessionId: 1n,
        email: 'x@example.com',
        roles: ['CANDIDATE'],
      };
    },
  };

  const routing = {
    findApplicationRoute: async (id: string) =>
      id === APP_A || id === APP_B
        ? {
            applicationId: id,
            companyId: 'companyAAAAA',
            candidateUserId:
              id === APP_A ? users.candA!.publicId : users.candB!.publicId,
          }
        : null,
    findJobRoute: async () => null,
    findUserVerification: async (userPublicId: string) => ({
      verified: verifiedUsers.has(userPublicId),
      active: true,
    }),
  };

  async function startApi(): Promise<Harness> {
    const parsed = parseValkeyUrl(VALKEY_URL!);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              queue: {
                host: parsed.host,
                port: parsed.port,
                database: parsed.database ?? 0,
                tls: parsed.tls ?? false,
                prefix,
              },
              realtime: {
                enabled: true,
                maxConnectionsPerSession: 8,
                maxSubscriptionsPerConnection: 64,
              },
              cors: { allowedOrigins: [ORIGIN] },
            }),
          ],
        }),
        RealtimeCoreModule,
      ],
      controllers: [RealtimeController],
      providers: [
        RealtimeTicketService,
        RealtimeTopicPolicy,
        RealtimeHub,
        WsServerService,
        MetricsService,
        VerificationWaitService,
        JwtAuthGuard,
        RolesGuard,
        { provide: SessionAuthenticatorService, useValue: authenticator },
        {
          provide: CompanyAccessService,
          useValue: { requireCompanyAccess: async () => undefined },
        },
      ],
    })
      .overrideProvider(RealtimeRoutingRepository)
      .useValue(routing)
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    app.get(WsServerService).attach(app.getHttpServer());
    await app.listen(0, '127.0.0.1');
    const harness = {
      app,
      port: (app.getHttpServer().address() as AddressInfo).port,
      hub: app.get(RealtimeHub),
    };
    verificationWait = app.get(VerificationWaitService);
    harnesses.push(harness);
    return harness;
  }

  async function waitFor(check: () => boolean, ms = 5000) {
    const deadline = Date.now() + ms;
    while (!check()) {
      if (Date.now() > deadline) throw new Error('timed out waiting');
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  async function waitForHubReady(h: Harness) {
    await waitFor(() => h.hub.isReady());
  }

  async function getTicket(h: Harness, user: string) {
    const res = await request(h.app.getHttpServer())
      .post('/api/realtime/tickets')
      .set('Origin', ORIGIN)
      .set('Authorization', `Bearer Bearer-${user}`)
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    return res.body.ticket as string;
  }

  interface Client {
    ws: WebSocket;
    frames: RealtimeServerFrame[];
    closed?: number;
  }

  function open(h: Harness, origin = ORIGIN): Client {
    const ws = new WebSocket(`ws://127.0.0.1:${h.port}/api/realtime/ws`, {
      headers: { Origin: origin },
    });
    sockets.push(ws);
    const client: Client = { ws, frames: [] };
    ws.on('message', (data) => client.frames.push(JSON.parse(data.toString())));
    ws.on('close', (code) => (client.closed = code));
    ws.on('error', () => undefined);
    return client;
  }

  const send = (c: Client, frame: RealtimeClientFrame) =>
    c.ws.send(JSON.stringify(frame));

  async function connect(h: Harness, user: string, topics: string[]) {
    const ticket = await getTicket(h, user);
    const c = open(h);
    await waitFor(() => c.ws.readyState === WebSocket.OPEN);
    send(c, { v: 1, type: 'authenticate', ticket });
    await waitFor(() => c.frames.some((f) => f.type === 'ready'));
    send(c, {
      v: 1,
      type: 'subscribe',
      requestId: 'r1',
      topics: topics as never,
    });
    await waitFor(() =>
      c.frames.some((f) => f.type === 'subscribed' || f.type === 'denied'),
    );
    return c;
  }

  function publishFromChild(publication: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          require.resolve('ts-node/dist/bin.js'),
          '--transpile-only',
          path.join(__dirname, '..', 'fixtures', 'realtime-publisher.ts'),
          JSON.stringify(publication),
        ],
        {
          cwd: path.join(__dirname, '..', '..'),
          env: {
            ...process.env,
            HIRESENSE_REALTIME_TEST_VALKEY_URL: VALKEY_URL,
            HIRESENSE_REALTIME_TEST_PREFIX: prefix,
          },
          stdio: ['ignore', 'ignore', 'pipe'],
        },
      );
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d));
      child.on('exit', (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`publisher exited ${code}: ${stderr}`)),
      );
    });
  }

  const applicationEvent = (
    applicationId: string,
    candidateUserId: string,
  ) => ({
    resource: 'matching',
    entityId: applicationId,
    audience: {
      kind: 'application',
      applicationId,
      companyId: 'companyAAAAA',
      candidateUserId,
    },
  });

  beforeAll(async () => {
    const parsed = parseValkeyUrl(VALKEY_URL!);
    admin = new Redis({
      host: parsed.host,
      port: parsed.port,
      db: parsed.database ?? 0,
      lazyConnect: false,
    });
    await startApi();
    await startApi();
    for (const h of harnesses) await waitForHubReady(h);
  }, 30_000);

  afterAll(async () => {
    for (const ws of sockets) ws.terminate();
    for (const h of harnesses) await h.app.close();
    let cursor = '0';
    do {
      const [next, keys] = await admin.scan(
        cursor,
        'MATCH',
        `${prefix}:*`,
        'COUNT',
        100,
      );
      cursor = next;
      if (keys.length > 0) await admin.del(...keys);
    } while (cursor !== '0');
    admin.disconnect();
  });

  it('reports the transport in public config', async () => {
    const res = await request(harnesses[0]!.app.getHttpServer())
      .get('/api/realtime/config')
      .expect(200);
    expect(res.body).toEqual({
      enabled: true,
      protocolVersion: 1,
      transports: ['websocket'],
    });
  });

  it('delivers a worker-process event to every API instance, only to authorized subscribers', async () => {
    const [api1, api2] = harnesses as [Harness, Harness];
    const a1 = await connect(api1, 'candA', [`application:${APP_A}`]);
    const a2 = await connect(api2, 'candA', [`application:${APP_A}`]);
    const b = await connect(api2, 'candB', [`application:${APP_A}`]);
    expect(b.frames).toContainEqual(
      expect.objectContaining({ type: 'denied', code: 'FORBIDDEN' }),
    );

    await publishFromChild(applicationEvent(APP_A, users.candA!.publicId));
    await waitFor(() =>
      [a1, a2].every((c) => c.frames.some((f) => f.type === 'invalidate')),
    );
    for (const c of [a1, a2]) {
      expect(c.frames.find((f) => f.type === 'invalidate')).toMatchObject({
        topic: `application:${APP_A}`,
        resource: 'matching',
        entityId: APP_A,
      });
    }
    await new Promise((r) => setTimeout(r, 300));
    expect(b.frames.some((f) => f.type === 'invalidate')).toBe(false);
  }, 30_000);

  it('routes the candidate list update to the me topic of the owning user only', async () => {
    const [api1] = harnesses as [Harness];
    const a = await connect(api1, 'candA', ['me']);
    const b = await connect(api1, 'candB', ['me']);
    await publishFromChild(applicationEvent(APP_A, users.candA!.publicId));
    await waitFor(() => a.frames.some((f) => f.type === 'invalidate'));
    await new Promise((r) => setTimeout(r, 300));
    expect(b.frames.some((f) => f.type === 'invalidate')).toBe(false);
  }, 30_000);

  it('accepts a ticket once across instances and rejects reuse', async () => {
    const [api1, api2] = harnesses as [Harness, Harness];
    const ticket = await getTicket(api1, 'candA');
    const first = open(api2);
    await waitFor(() => first.ws.readyState === WebSocket.OPEN);
    send(first, { v: 1, type: 'authenticate', ticket });
    await waitFor(() => first.frames.some((f) => f.type === 'ready'));
    const reuse = open(api1);
    await waitFor(() => reuse.ws.readyState === WebSocket.OPEN);
    send(reuse, { v: 1, type: 'authenticate', ticket });
    await waitFor(() => reuse.closed !== undefined);
    expect(reuse.closed).toBe(4401);
    expect(reuse.frames.some((f) => f.type === 'ready')).toBe(false);
  }, 30_000);

  it('rejects upgrades from an unlisted origin before the handshake', async () => {
    const [api1] = harnesses as [Harness];
    const ws = new WebSocket(`ws://127.0.0.1:${api1.port}/api/realtime/ws`, {
      headers: { Origin: 'https://evil.example' },
    });
    sockets.push(ws);
    const status = await new Promise<number>((resolve) => {
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('error', () => undefined);
    });
    expect(status).toBe(403);
  });

  it('reports unavailable and closes when the subscriber connection is lost, then recovers', async () => {
    const [api1] = harnesses as [Harness];
    const live = await connect(api1, 'candA', ['me']);
    await admin.call('CLIENT', 'KILL', 'TYPE', 'pubsub');
    await waitFor(() => live.closed !== undefined);
    expect(live.closed).toBe(1013);
    expect(live.frames.some((f) => f.type === 'unavailable')).toBe(true);
    // The subscriber reconnects; only then do new sockets become ready again.
    await waitFor(() => api1.hub.isReady(), 15_000);
    const again = await connect(api1, 'candA', ['me']);
    await publishFromChild({
      resource: 'notifications',
      audience: { kind: 'user', userId: users.candA!.publicId },
    });
    await waitFor(() => again.frames.some((f) => f.type === 'invalidate'));
  }, 40_000);

  it('completes email verification waits without ever creating a session', async () => {
    const [api1, api2] = harnesses as [Harness, Harness];
    const grant = await verificationWait.issue('pending-user-1');
    expect(grant).toBeDefined();
    const pending = await request(api1.app.getHttpServer())
      .post('/api/realtime/verification/status')
      .set('Origin', ORIGIN)
      .send({ capability: grant!.capability })
      .expect(200);
    expect(pending.body).toEqual({ status: 'PENDING' });
    await request(api1.app.getHttpServer())
      .post('/api/realtime/verification/status')
      .set('Origin', ORIGIN)
      .send({ capability: 'a'.repeat(43) })
      .expect(401);

    const ticketRes = await request(api1.app.getHttpServer())
      .post('/api/realtime/verification/tickets')
      .set('Origin', ORIGIN)
      .send({ capability: grant!.capability })
      .expect(200);
    expect(ticketRes.body.state).toBe('pending');
    const c = open(api2);
    await waitFor(() => c.ws.readyState === WebSocket.OPEN);
    send(c, { v: 1, type: 'authenticate', ticket: ticketRes.body.ticket });
    await waitFor(() => c.frames.some((f) => f.type === 'ready'));
    send(c, { v: 1, type: 'subscribe', requestId: 'r', topics: ['me'] });
    await waitFor(() => c.frames.some((f) => f.type === 'denied'));

    verifiedUsers.add('pending-user-1');
    await publishFromChild({
      resource: 'account',
      audience: { kind: 'verification', userId: 'pending-user-1' },
    });
    await waitFor(() => c.frames.some((f) => f.type === 'email-verified'));
    await waitFor(() => c.closed !== undefined);
    expect(c.closed).toBe(1000);

    const done = await request(api1.app.getHttpServer())
      .post('/api/realtime/verification/tickets')
      .set('Origin', ORIGIN)
      .send({ capability: grant!.capability })
      .expect(200);
    expect(done.body).toEqual({ state: 'verified' });
  }, 30_000);
});
