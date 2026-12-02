import { log, vlog } from '../log.js';
import type { AbortHandle } from './abort.js';
import { detectChallenge, waitForHumanChallengeClear } from './auth.js';
import { CrawlFailure, ThrottledError } from './failure.js';
import type { RequestGovernor } from './governor.js';
import type { HttpClient } from './http-client.js';
import type { SiteConfig } from './site-config.js';
import type { TabPool } from './tab-pool.js';

export { ThrottledError };

export interface FetchLane {
  name: string;
  governor: RequestGovernor;
  http?: HttpClient;
}

export type FetchKind = 'job' | 'company' | 'listing';

export interface FetchedPage {
  status: number;
  html: string;
  finalUrl: string;
  via?: 'http' | 'browser';
}

export interface FetchDeps {
  pool: TabPool;
  governor: RequestGovernor;
  config: SiteConfig;
  abort: AbortHandle;
  challengeTimeoutMs: number;
  /** Plain HTTP client sharing the browser cookies; the browser is the fallback. */
  http?: HttpClient;
  stats?: { http: number; browser: number; lanes?: Record<string, number> };
  /**
   * Independent request lanes (e.g. IPv4 and IPv6), each with its own pacing and HTTP client.
   * Requests go to the lane that can start soonest; when absent, `governor`/`http` form one lane.
   */
  lanes?: FetchLane[];
  /** Set per request: the lane the request runs on (for log lines). */
  laneName?: string;
  /** Diagnostics: why the HTTP attempt was abandoned in favour of the browser. */
  onFallback?: (info: {
    url: string;
    kind: FetchKind;
    reason: string;
    httpStatus?: number;
  }) => void;
}

const READY_SELECTOR: Record<FetchKind, string> = {
  job: '.box-job-information-detail-item, .box-header-job',
  company: 'h1',
  listing: '#job-listing-paginate-text, .job-item-search-result',
};

const HTTP_MARKER: Record<FetchKind, RegExp> = {
  job: /box-header-job|box-job-information-detail-item/,
  company: /<h1[\s>]/,
  listing: /job-listing-paginate-text|job-item-search-result/,
};
const CHALLENGE_MARKER =
  /<title>\s*(?:Just a moment|Attention Required|Access denied)|challenge-platform\/h\/b\/orchestrate|cf-challenge/i;

function throttledBy(deps: FetchDeps, why: string): never {
  const cooldown = deps.governor.recordThrottle();
  log(
    'warn',
    `throttled${deps.laneName ? ` on ${deps.laneName}` : ''} (${why}); pausing ${Math.round(cooldown / 1000)}s`,
  );
  vlog(
    () =>
      `governor after throttle: cooldown ${cooldown}ms, rate ${deps.governor.rate.toFixed(3)}/s, ceiling ${deps.governor.rateCeiling.toFixed(3)}/s`,
  );
  throw new ThrottledError(cooldown, why);
}

async function tryHttp(
  deps: FetchDeps,
  url: string,
  kind: FetchKind,
  jobIdRequested: string | null,
): Promise<FetchedPage | { fallback: string; httpStatus?: number } | null> {
  if (!deps.http) return null;
  try {
    const res = await deps.http.get(url, { timeout: 30_000, maxRedirects: 5 });
    const status = res.status();
    if (status === 429) throttledBy(deps, 'HTTP 429');
    if (status === 404) {
      vlog(`fetch ${kind} ${url}: HTTP 404`);
      throw new CrawlFailure(
        kind === 'job' ? 'JOB_NOT_FOUND' : 'NAVIGATION_FAILED',
        `HTTP 404 ${url}`,
      );
    }
    if (status !== 200) return { fallback: `HTTP ${status}`, httpStatus: status };
    const html = await res.text();
    if (CHALLENGE_MARKER.test(html.slice(0, 20_000))) {
      return { fallback: 'challenge page', httpStatus: status };
    }
    const finalUrl = res.url();
    // A removed job redirects to a generic page; the extractor reports it as removed.
    const redirectedAway =
      kind === 'job' && jobIdRequested != null && !finalUrl.includes(jobIdRequested);
    if (!redirectedAway && !HTTP_MARKER[kind].test(html)) {
      return {
        fallback: `expected ${kind} markup missing (${html.length} bytes)`,
        httpStatus: status,
      };
    }
    return { status, html, finalUrl, via: 'http' };
  } catch (err) {
    if (err instanceof ThrottledError || err instanceof CrawlFailure) throw err;
    return {
      fallback: `request error: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
    };
  }
}

let laneTurn = 0;

function pickLane(lanes: FetchLane[]): FetchLane {
  let best = lanes[0]!;
  let bestWait = Infinity;
  for (let i = 0; i < lanes.length; i += 1) {
    const lane = lanes[(laneTurn + i) % lanes.length]!;
    const wait = lane.governor.waitEstimateMs();
    if (wait < bestWait) {
      best = lane;
      bestWait = wait;
    }
  }
  laneTurn += 1;
  return best;
}

export async function fetchHtml(
  deps: FetchDeps,
  url: string,
  kind: FetchKind,
): Promise<FetchedPage> {
  const lanes =
    deps.lanes && deps.lanes.length > 0
      ? deps.lanes
      : [{ name: 'default', governor: deps.governor, http: deps.http }];
  const lane = pickLane(lanes);
  const result = await fetchOnLane(
    { ...deps, governor: lane.governor, http: lane.http, laneName: lane.name },
    lane.name,
    url,
    kind,
  );
  if (deps.stats) {
    deps.stats.lanes ??= {};
    deps.stats.lanes[lane.name] = (deps.stats.lanes[lane.name] ?? 0) + 1;
  }
  return result;
}

async function fetchOnLane(
  deps: FetchDeps,
  lane: string,
  url: string,
  kind: FetchKind,
): Promise<FetchedPage> {
  const startedAt = Date.now();
  await deps.governor.acquire(deps.abort.signal);
  if (deps.abort.aborted) throw new CrawlFailure('NAVIGATION_FAILED', 'aborted');
  vlog(
    () =>
      `fetch ${kind} ${url} [${lane}]: governor slot after ${Date.now() - startedAt}ms (rate ${deps.governor.rate.toFixed(2)}/s, ceiling ${deps.governor.rateCeiling.toFixed(2)}/s)`,
  );
  const httpStartedAt = Date.now();
  const viaHttp = await tryHttp(
    deps,
    url,
    kind,
    /\/(?:[^/]*-j)?(\d+)\.html/.exec(url)?.[1] ?? null,
  );
  if (viaHttp && 'html' in viaHttp) {
    if (deps.stats) deps.stats.http += 1;
    deps.governor.recordSuccess();
    vlog(
      () =>
        `fetch ${kind} ${url}: HTTP ${viaHttp.status} ${(viaHttp.html.length / 1024).toFixed(0)}KB in ${Date.now() - httpStartedAt}ms${viaHttp.finalUrl !== url ? ` -> redirected to ${viaHttp.finalUrl}` : ''}`,
    );
    return viaHttp;
  }
  if (viaHttp) {
    log('warn', `http fetch failed (${viaHttp.fallback}), falling back to browser: ${url}`);
    deps.onFallback?.({ url, kind, reason: viaHttp.fallback, httpStatus: viaHttp.httpStatus });
  }
  if (deps.stats) deps.stats.browser += 1;
  if (!viaHttp) vlog(`fetch ${kind} ${url}: no HTTP client, using the browser`);
  const browserStartedAt = Date.now();
  const viaBrowser = await fetchViaBrowser(deps, url, kind);
  vlog(
    () =>
      `fetch ${kind} ${url}: browser HTTP ${viaBrowser.status} ${(viaBrowser.html.length / 1024).toFixed(0)}KB in ${Date.now() - browserStartedAt}ms${viaBrowser.finalUrl !== url ? ` -> ${viaBrowser.finalUrl}` : ''}`,
  );
  return viaBrowser;
}

async function fetchViaBrowser(
  deps: FetchDeps,
  url: string,
  kind: FetchKind,
): Promise<FetchedPage> {
  const tab = await deps.pool.acquire();
  let recycle = false;
  try {
    const { page } = tab;

    let status: number;
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      status = response?.status() ?? 0;
    } catch (err) {
      recycle = true;
      throw new CrawlFailure(
        'NAVIGATION_FAILED',
        `${url}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
      );
    }

    const throttled = (why: string): never => {
      const cooldown = deps.governor.recordThrottle();
      log('warn', `throttled (${why}); pausing ${Math.round(cooldown / 1000)}s`);
      throw new ThrottledError(cooldown, why);
    };

    if (status === 429) throttled('HTTP 429');
    if (status === 404) {
      throw new CrawlFailure(
        kind === 'job' ? 'JOB_NOT_FOUND' : 'NAVIGATION_FAILED',
        `HTTP 404 ${url}`,
      );
    }

    const challenge = await detectChallenge(page, deps.config);
    if (challenge === 'RATE_LIMITED') throttled('rate-limit page');
    if (challenge === 'ACCESS_DENIED') throw new CrawlFailure('ACCESS_DENIED', url);
    if (challenge === 'AUTH_CHALLENGE') {
      deps.governor.recordThrottle();
      const cleared = await waitForHumanChallengeClear(page, deps.config, {
        timeoutMs: deps.challengeTimeoutMs,
        aborted: () => deps.abort.aborted,
      });
      if (!cleared) throw new CrawlFailure('AUTH_CHALLENGE', `challenge not cleared at ${url}`);
    } else if (status >= 400) {
      throw new CrawlFailure(
        status === 403 ? 'ACCESS_DENIED' : 'NAVIGATION_FAILED',
        `HTTP ${status} ${url}`,
      );
    }

    await page
      .waitForSelector(READY_SELECTOR[kind], { state: 'attached', timeout: 15_000 })
      .catch(() => undefined);
    const html = await page.content();
    const finalUrl = page.url();
    deps.governor.recordSuccess();
    return { status, html, finalUrl, via: 'browser' };
  } catch (err) {
    if (!(err instanceof ThrottledError) && !(err instanceof CrawlFailure)) recycle = true;
    throw err;
  } finally {
    await tab.release({ recycle });
  }
}
