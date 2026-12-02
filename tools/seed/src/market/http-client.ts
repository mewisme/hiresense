import dns from 'node:dns';
import type net from 'node:net';
import https from 'node:https';
import zlib from 'node:zlib';

/** The subset of Playwright's APIRequestContext.get the fetcher relies on. */
export interface HttpResponse {
  status(): number;
  text(): Promise<string>;
  url(): string;
}

export interface HttpClient {
  get(url: string, options?: { timeout?: number; maxRedirects?: number }): Promise<HttpResponse>;
}

const MAX_BODY_BYTES = 32 * 1024 * 1024;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:152.0) Gecko/20100101 Firefox/152.0';

/**
 * Name lookup pinned to one family. The OS resolver can answer ENOENT for AAAA when it sees
 * no global IPv6 address yet (notably on Windows); asking the DNS server directly lets the
 * connection attempt decide whether the family is actually usable.
 */
function familyLookup(family: 4 | 6): net.LookupFunction {
  return (hostname, options, callback) => {
    const reply = (addresses: Array<{ address: string; family: number }>) => {
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0]!.address, addresses[0]!.family);
    };
    dns.lookup(hostname, { family, all: true }, (err, found) => {
      if (!err && found.length > 0) return reply(found);
      const resolve = family === 6 ? dns.resolve6 : dns.resolve4;
      resolve(hostname, (err2, addresses) => {
        if (err2 || addresses.length === 0)
          return callback((err ?? err2) as NodeJS.ErrnoException, '', family);
        reply(addresses.map((address) => ({ address, family })));
      });
    });
  };
}

function decode(body: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? '').trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.gunzipSync(body);
    case 'deflate':
      return zlib.inflateSync(body);
    case 'br':
      return zlib.brotliDecompressSync(body);
    default:
      return body;
  }
}

function requestOnce(
  url: string,
  family: 4 | 6,
  timeoutMs: number,
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'GET',
        family,
        lookup: familyLookup(family),
        timeout: timeoutMs,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.6,en;q=0.5',
          'Accept-Encoding': 'gzip, deflate, br',
          'Upgrade-Insecure-Requests': '1',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            req.destroy(new Error(`response larger than ${MAX_BODY_BYTES} bytes`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)));
    req.on('error', reject);
    req.end();
  });
}

/**
 * Plain HTTPS GET pinned to one IP family. Used so IPv4 and IPv6 traffic can be paced
 * independently: the site rate-limits each address family separately.
 */
export function createFamilyHttpClient(family: 4 | 6): HttpClient {
  return {
    async get(url, options = {}) {
      const timeout = options.timeout ?? 30_000;
      const maxRedirects = options.maxRedirects ?? 5;
      let current = url;
      for (let hop = 0; ; hop += 1) {
        const res = await requestOnce(current, family, timeout);
        const location = res.headers.location;
        if (
          res.status >= 300 &&
          res.status < 400 &&
          typeof location === 'string' &&
          hop < maxRedirects
        ) {
          current = new URL(location, current).toString();
          continue;
        }
        const finalUrl = current;
        const body =
          res.status === 204
            ? Buffer.alloc(0)
            : decode(res.body, res.headers['content-encoding'] as string | undefined);
        return {
          status: () => res.status,
          text: async () => body.toString('utf8'),
          url: () => finalUrl,
        };
      }
    },
  };
}
