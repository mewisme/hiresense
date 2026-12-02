import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

/** Test-only: a real local HTTP server so specs exercise the real fetch path. */
export interface CapturedRequest {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
  json(): Record<string, unknown>;
}

export interface FakeReply {
  status?: number;
  json?: unknown;
  body?: string | Buffer;
  headers?: Record<string, string>;
  /** Send the body in chunks without Content-Length. */
  chunks?: Buffer[];
  delayMs?: number;
}

export type FakeHandler = (
  request: CapturedRequest,
) => FakeReply | Promise<FakeReply>;

export class FakeHttpServer {
  readonly requests: CapturedRequest[] = [];
  private active = 0;
  maxConcurrent = 0;
  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly server: Server,
    readonly url: string,
  ) {}

  static async start(handler: FakeHandler): Promise<FakeHttpServer> {
    // eslint-disable-next-line prefer-const -- assigned after the handler closure that reads it is created
    let instance: FakeHttpServer | undefined;
    const server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (chunk: Buffer) => parts.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(parts);
        const captured: CapturedRequest = {
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: req.headers,
          body,
          json: () =>
            JSON.parse(body.toString('utf8')) as Record<string, unknown>,
        };
        instance?.requests.push(captured);
        if (instance) {
          instance.active += 1;
          instance.maxConcurrent = Math.max(
            instance.maxConcurrent,
            instance.active,
          );
        }
        void (async () => {
          try {
            const reply = await handler(captured);
            if (reply.delayMs)
              await new Promise((resolve) =>
                setTimeout(resolve, reply.delayMs),
              );
            if (res.destroyed) return;
            const headers: Record<string, string> = { ...reply.headers };
            if (reply.json !== undefined)
              headers['content-type'] = 'application/json';
            res.writeHead(reply.status ?? 200, headers);
            if (reply.chunks) {
              for (const chunk of reply.chunks) {
                if (res.destroyed) break;
                res.write(chunk);
              }
              res.end();
            } else
              res.end(
                reply.json !== undefined
                  ? JSON.stringify(reply.json)
                  : (reply.body ?? ''),
              );
          } finally {
            if (instance) instance.active -= 1;
          }
        })();
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    instance = new FakeHttpServer(server, `http://127.0.0.1:${port}`);
    server.on('connection', (socket) => {
      instance?.sockets.add(socket);
      socket.on('close', () => instance?.sockets.delete(socket));
    });
    return instance;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
