import fs from 'node:fs';
import path from 'node:path';

import type { BrowserContext } from 'playwright-core';

import { log, logBanner, setLogSink, setVerbose } from '../log.js';
import { PATHS, ensureMarketDirs } from '../paths.js';
import { AbortHandle } from './abort.js';
import { ensureAuth, type AuthMode } from './auth.js';
import { launchBrowser } from './browser.js';
import { loadOrFetchCategoryTree, parseCategoryTree } from './categories.js';
import {
  runEngine,
  type AssetRecord,
  type CompanyRecord,
  type DiscoveryRecord,
  type EngineResult,
  type JobRecord,
} from './engine.js';
import { FailureLog } from './failure-log.js';
import { fetchHtml } from './fetcher.js';
import { RequestGovernor } from './governor.js';
import { buildLanes } from './lanes.js';
import { ensureLocationList } from './locations.js';
import { loadSiteConfig } from './site-config.js';
import { acquireRunLock, JsonlStore } from './state-store.js';
import { TabPool } from './tab-pool.js';

export interface CrawlOptions {
  stage: 'categories' | 'discover' | 'fetch' | 'assets' | 'all';
  maxTabs: number;
  rate: number;
  minRate: number;
  maxRate: number;
  l1?: number[];
  priorityL1?: number[];
  priorityJobs?: number;
  verbose?: boolean;
  paths: 'auto' | 'first' | 'all';
  maxJobs?: number;
  headed: boolean;
  auth: AuthMode;
  challengeTimeoutMs: number;
  skipFailed: boolean;
  refreshCategories: boolean;
}

const BLOCKED_URL =
  /(google-analytics|googletagmanager|google\.com\/maps|doubleclick|facebook|tiktok|clarity|hotjar|zalo\.me|linkedin|youtube|criteo|adsystem)/i;
const BLOCKED_RESOURCES = new Set(['image', 'font', 'media']);

function validate(opts: CrawlOptions): void {
  if (!Number.isInteger(opts.maxTabs) || opts.maxTabs < 1 || opts.maxTabs > 6) {
    throw new Error('--max-tabs must be an integer from 1 to 6');
  }
  for (const [name, value] of [
    ['--rate', opts.rate],
    ['--min-rate', opts.minRate],
    ['--max-rate', opts.maxRate],
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  }
  if (opts.minRate > opts.maxRate) throw new Error('--min-rate must not exceed --max-rate');
  if (opts.maxJobs != null && (!Number.isInteger(opts.maxJobs) || opts.maxJobs < 1)) {
    throw new Error('--max-jobs must be a positive integer');
  }
  if (opts.l1?.some((n) => !Number.isInteger(n)))
    throw new Error('--l1 must be a comma-separated list of ids');
}

async function prepareContext(context: BrowserContext): Promise<void> {
  // tsx injects __name() into serialized functions; Playwright evaluates them in the page.
  await context.addInitScript('window.__name = (f) => f;');
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = request.url();
    if (url.includes('challenges.cloudflare.com')) return route.continue();
    if (BLOCKED_RESOURCES.has(request.resourceType()) || BLOCKED_URL.test(url))
      return route.abort();
    return route.continue();
  });
}

export async function runCrawl(opts: CrawlOptions): Promise<EngineResult> {
  validate(opts);
  setVerbose(opts.verbose === true);
  const config = loadSiteConfig();
  ensureMarketDirs();
  const releaseLock = acquireRunLock(PATHS.stateDir);
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const failureLog = new FailureLog(PATHS.logs, runId);
  const logFd = fs.openSync(path.join(PATHS.logs, `crawl-${runId}.log`), 'a');
  setLogSink((text) => {
    try {
      fs.writeSync(logFd, `${new Date().toISOString()} ${text}`);
    } catch {
      // never let logging break the crawl
    }
  });
  log(
    'info',
    `run ${runId}: log ${path.join(PATHS.logs, `crawl-${runId}.log`)}, failures ${failureLog.failuresFile}`,
  );
  log('info', `options ${JSON.stringify(opts)}; node ${process.version}`);
  const abort = new AbortHandle();
  const onSignal = () => {
    if (abort.aborted) return;
    abort.abort();
    log('warn', 'stop requested — finishing in-flight work, saving state, then exit');
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const stores = {
    discovery: await JsonlStore.open<DiscoveryRecord>(path.join(PATHS.stateDir, 'discovery.jsonl')),
    jobs: await JsonlStore.open<JobRecord>(path.join(PATHS.stateDir, 'jobs.jsonl')),
    companies: await JsonlStore.open<CompanyRecord>(path.join(PATHS.stateDir, 'companies.jsonl')),
    assets: await JsonlStore.open<AssetRecord>(path.join(PATHS.stateDir, 'assets.jsonl')),
    meta: await JsonlStore.open<string>(path.join(PATHS.stateDir, 'meta.jsonl')),
  };

  let browserHandle: Awaited<ReturnType<typeof launchBrowser>> | null = null;
  let pool: TabPool | null = null;
  try {
    logBanner('TopCV crawl', [
      `stage ${opts.stage}   paths ${opts.paths}   tabs ${opts.maxTabs}`,
      `rate ${opts.rate}/s (min ${opts.minRate}, max ${opts.maxRate})`,
      `state ${PATHS.stateDir}`,
      opts.l1?.length ? `l1 filter ${opts.l1.join(',')}` : 'l1 filter none',
      opts.maxJobs ? `max jobs ${opts.maxJobs}` : 'max jobs unlimited',
    ]);
    if (!opts.headed) {
      log('warn', 'headed=off — if Cloudflare appears, re-run with --headed so you can solve it');
    }

    browserHandle = await launchBrowser({
      headed: opts.headed,
      storageStatePath: opts.auth !== 'off' ? authStateIfPresent() : null,
    });
    const { context } = browserHandle;
    await prepareContext(context);
    if (opts.auth !== 'off') {
      const creds = await ensureAuth(context, config, opts.auth, undefined, () => abort.aborted);
      log(creds ? 'ok' : 'info', creds ? 'authenticated (credentials not logged)' : 'auth skipped');
    }

    const governor = new RequestGovernor({
      initialRate: opts.rate,
      minRate: opts.minRate,
      maxRate: opts.maxRate,
      baseCooldownMs: 15_000,
      maxCooldownMs: 300_000,
    });
    pool = new TabPool(context, opts.maxTabs);

    const treeJson = await loadOrFetchCategoryTree(
      context,
      config,
      governor,
      opts.refreshCategories,
      abort.signal,
    );
    const tree = parseCategoryTree(treeJson);
    if (opts.stage === 'categories') {
      log('ok', `category tree ready: ${tree.nodes.size} nodes`);
      return { exitCode: 0, counters: { categoryNodes: tree.nodes.size } };
    }

    const baseUrl = config.baseUrl.replace(/\/+$/, '');
    const lanes = await buildLanes(baseUrl, {
      rate: opts.rate,
      minRate: opts.minRate,
      maxRate: opts.maxRate,
    });
    if (lanes.length === 0)
      log('warn', 'no direct HTTP lane is reachable; using the browser request context');
    await ensureLocationList(baseUrl, () => (lanes[0]?.governor ?? governor).acquire(abort.signal));
    const fetchStats: { http: number; browser: number; lanes?: Record<string, number> } = {
      http: 0,
      browser: 0,
    };
    const fetchDeps = {
      pool,
      governor,
      config,
      abort,
      challengeTimeoutMs: opts.challengeTimeoutMs,
      http: lanes.length === 0 ? context.request : undefined,
      lanes: lanes.length > 0 ? lanes : undefined,
      stats: fetchStats,
      onFallback: (info: {
        url: string;
        kind: 'job' | 'company' | 'listing';
        reason: string;
        httpStatus?: number;
      }) =>
        failureLog.record({
          event: 'http_fallback',
          kind: info.kind,
          url: info.url,
          message: info.reason,
          httpStatus: info.httpStatus,
        }),
    };
    const activePool = pool;
    return await runEngine(
      {
        baseUrl: config.baseUrl.replace(/\/+$/, ''),
        fetcher: { fetchHtml: (url, kind) => fetchHtml(fetchDeps, url, kind) },
        failureLog,
        assets: {
          download: async (url) => {
            const res = await context.request.get(url, {
              headers: { Referer: `${config.baseUrl.replace(/\/+$/, '')}/` },
              timeout: 20_000,
            });
            return {
              status: res.status(),
              body: await res.body(),
              contentType: res.headers()['content-type'] ?? null,
            };
          },
        },
        stores,
        tree,
        dirs: { rawJobs: PATHS.rawJobs, rawCompanies: PATHS.rawCompanies, assets: PATHS.assets },
        abort,
        now: () => new Date(),
        progressInfo: () => {
          const laneInfo =
            lanes.length > 0
              ? lanes
                  .map(
                    (l) =>
                      `${l.name} ${l.governor.rate.toFixed(2)}/s (${fetchStats.lanes?.[l.name] ?? 0} req)`,
                  )
                  .join(', ')
              : `rate=${governor.rate.toFixed(2)}/s`;
          return `${laneInfo}, http=${fetchStats.http}, browser-fallback=${fetchStats.browser}, tabs=${activePool.capacity}`;
        },
      },
      {
        stage: opts.stage,
        concurrency: Math.max(opts.maxTabs, lanes.length * 2),
        l1: opts.l1,
        priorityL1: opts.priorityL1,
        priorityJobs: opts.priorityJobs,
        paths: opts.paths,
        maxJobs: opts.maxJobs,
        skipFailed: opts.skipFailed,
      },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    failureLog.record({
      event: 'crash',
      kind: 'run',
      code: err instanceof Error ? err.name : 'Error',
      message,
      stack: err instanceof Error ? err.stack : undefined,
    });
    log('fail', err instanceof Error && err.stack ? err.stack : message);
    throw err;
  } finally {
    for (const store of Object.values(stores)) {
      await (store as JsonlStore<unknown>)
        .flush()
        .catch((err) => log('fail', `state flush failed: ${String(err)}`));
    }
    await pool?.close().catch(() => undefined);
    await browserHandle?.browser.close().catch(() => undefined);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    releaseLock();
    setLogSink(null);
    fs.closeSync(logFd);
  }
}

function authStateIfPresent(): string | null {
  return fs.existsSync(PATHS.authState) ? PATHS.authState : null;
}
