import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { log, logBanner, vlog } from '../log.js';
import type { AbortHandle } from './abort.js';
import type { CategoryTarget, ParsedCategoryTree } from './categories.js';
import { extractCompanyPage } from './company.js';
import { extractListingPage } from './discover.js';
import { CrawlFailure, ThrottledError } from './failure.js';
import type { FailureSink } from './failure-log.js';
import { extractJobPage } from './job.js';
import type { JsonlStore } from './state-store.js';
import { writeBufferIfAbsent, writeJsonIfAbsent } from './storage.js';
import { categoryListUrl } from './topcv-urls.js';

export interface DiscoveryRecord {
  key: string;
  status: 'PENDING' | 'WALKING' | 'DONE';
  canonicalPath: string | null;
  totalPages: number | null;
  reportedTotal: number | null;
  /** Page cursor: a page is added only after its jobs were stored. */
  donePages: number[];
  found: number;
  /** True once the target was walked by code that tags jobs with their L1 category. */
  tagged?: boolean;
  updatedAt: string;
}

export interface JobRecord {
  id: string;
  url: string;
  status: 'DISCOVERED' | 'FETCHED' | 'REMOVED' | 'FAILED';
  attempts: number;
  lastError: string | null;
  companyId: string | null;
  companyUrl: string | null;
  /** L1 categories whose listings contained this job (set by discovery). */
  l1?: number[];
  updatedAt: string;
}

export interface CompanyRecord {
  id: string;
  url: string;
  status: 'DISCOVERED' | 'FETCHED' | 'FAILED';
  attempts: number;
  lastError: string | null;
  updatedAt: string;
}

export interface AssetRecord {
  status: 'OK' | 'FAILED' | 'PENDING';
  sourceUrl: string;
  path?: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes?: number;
  sha256?: string;
  error?: string;
}

export type FetchKind = 'job' | 'company' | 'listing';

export interface EngineDeps {
  /** Site origin used to build listing URLs (e.g. https://www.topcv.vn). */
  baseUrl: string;
  fetcher: {
    fetchHtml(
      url: string,
      kind: FetchKind,
    ): Promise<{ status: number; html: string; finalUrl: string; via?: 'http' | 'browser' }>;
  };
  /** Optional diagnostics sink: failures, throttles and HTML snapshots of failed extractions. */
  failureLog?: FailureSink;
  assets: {
    download(url: string): Promise<{ status: number; body: Buffer; contentType: string | null }>;
  };
  stores: {
    discovery: JsonlStore<DiscoveryRecord>;
    jobs: JsonlStore<JobRecord>;
    companies: JsonlStore<CompanyRecord>;
    assets: JsonlStore<AssetRecord>;
    meta: JsonlStore<string>;
  };
  tree: ParsedCategoryTree;
  dirs: { rawJobs: string; rawCompanies: string; assets: string };
  abort: AbortHandle;
  now(): Date;
  /** Extra text appended to progress lines (e.g. current rate and tab count). */
  progressInfo?: () => string;
  /** Asset download pacing; defaults 300 ms spacing and 10 s wait after a 429. */
  assetSpacingMs?: number;
  assetThrottleWaitMs?: number;
}

export interface EngineOptions {
  stage: 'categories' | 'discover' | 'fetch' | 'assets' | 'all';
  concurrency: number;
  l1?: number[];
  paths: 'auto' | 'first' | 'all';
  maxJobs?: number;
  skipFailed: boolean;
  /** L1 categories to discover first and whose jobs are fetched before any others. */
  priorityL1?: number[];
  /** Priority jobs (FETCHED, overall) to reach before the normal order resumes; default 500. */
  priorityJobs?: number;
}

export interface EngineResult {
  exitCode: 0 | 2 | 3;
  counters: Record<string, number>;
}

const MAX_ATTEMPTS = 3;
const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const DRAIN_TIMEOUT_MS = 30_000;
const PROGRESS_EVERY = 20;
const FATAL_CODES = new Set(['ACCESS_DENIED', 'AUTH_CHALLENGE']);

interface Task {
  kind: 'discover' | 'company' | 'job';
  /** A discovery task of a priority category. */
  priority?: boolean;
  run(): Promise<void>;
  /** Put the task's item back on its queue (front: no attempt consumed). */
  requeue(front: boolean): void;
  fail(err: unknown): void;
  /** What the task is working on, for diagnostics. */
  describe(): { kind: 'job' | 'company' | 'listing'; id: string; url: string; attempt: number };
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function pathnameOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

function removeTmpFiles(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) removeTmpFiles(full);
    else if (entry.name.endsWith('.tmp')) fs.rmSync(full, { force: true });
  }
}

function readCompanyRefFromRawJob(file: string): { id: string; url: string } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    if (typeof raw.externalCompanyId === 'string' && typeof raw.companyProfileUrl === 'string') {
      return { id: raw.externalCompanyId, url: raw.companyProfileUrl };
    }
  } catch {
    // Unreadable raw file: leave company linkage to a later fetch.
  }
  return null;
}

export function detectImage(body: Buffer): {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
} | null {
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    body.length >= 4 &&
    body[0] === 0x89 &&
    body[1] === 0x50 &&
    body[2] === 0x4e &&
    body[3] === 0x47
  ) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (
    body.length >= 12 &&
    body.toString('latin1', 0, 4) === 'RIFF' &&
    body.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  return null;
}

export async function runEngine(deps: EngineDeps, opts: EngineOptions): Promise<EngineResult> {
  const { stores, dirs, abort } = deps;
  const doDiscover = opts.stage === 'discover' || opts.stage === 'all';
  const doFetch = opts.stage === 'fetch' || opts.stage === 'all';
  const doAssets = opts.stage === 'assets' || opts.stage === 'all';
  const nowIso = () => deps.now().toISOString();
  const rawJobPath = (id: string) => path.join(dirs.rawJobs, `${id}.json`);
  const rawCompanyPath = (id: string) => path.join(dirs.rawCompanies, `${id}.json`);

  const priorityL1 = new Set(opts.priorityL1 ?? []);
  const priorityTarget = opts.priorityJobs ?? 500;
  const isPriorityTarget = (t: CategoryTarget) => priorityL1.has(t.l1);
  const isPriorityJob = (id: string) =>
    stores.jobs.get(id)?.l1?.some((l) => priorityL1.has(l)) === true;

  let priorityFetched = 0;
  const run = {
    throttled: 0,
    tasksCompleted: 0,
    jobsFetchedThisRun: 0,
    jobsInFlight: 0,
    priorityInFlight: 0,
    failedTargets: 0,
    failedPages: 0,
    maxJobsHit: false,
  };
  let fatal: CrawlFailure | null = null;

  for (const dir of [dirs.rawJobs, dirs.rawCompanies, dirs.assets]) removeTmpFiles(dir);
  reconcile();

  // ---- discovery targets ------------------------------------------------
  let targets: CategoryTarget[] = [];
  if (doDiscover) {
    const mode = await resolvePathsMode();
    targets = deps.tree
      .targets(mode)
      .filter((t) => !opts.l1 || opts.l1.length === 0 || opts.l1.includes(t.l1));
    for (const t of targets) {
      if (!stores.discovery.has(t.key)) {
        stores.discovery.set(t.key, {
          key: t.key,
          status: 'PENDING',
          canonicalPath: null,
          totalPages: null,
          reportedTotal: null,
          donePages: [],
          found: 0,
          tagged: true,
          updatedAt: nowIso(),
        });
      }
    }
    // Targets of a priority category walked before jobs were tagged are re-walked once
    // (their pages are cheap) so already-discovered jobs learn which L1 they belong to.
    for (const t of targets) {
      const rec = stores.discovery.get(t.key)!;
      if (priorityL1.has(t.l1) && !rec.tagged && rec.totalPages !== null) {
        stores.discovery.set(t.key, {
          ...rec,
          status: 'WALKING',
          donePages: [],
          found: 0,
          tagged: true,
          updatedAt: nowIso(),
        });
      }
    }
  }

  printResumeBanner(targets);

  // ---- queues -----------------------------------------------------------
  const discoverQueue: Array<{ target: CategoryTarget; page: number }> = [];
  const companyQueue: string[] = [];
  const jobQueue: string[] = [];
  const pageAttempts = new Map<string, number>();

  // Priority categories go first; every later insertion keeps them ahead of the rest.
  function enqueueDiscover(item: { target: CategoryTarget; page: number }): void {
    if (!isPriorityTarget(item.target)) {
      discoverQueue.push(item);
      return;
    }
    let at = 0;
    while (at < discoverQueue.length && isPriorityTarget(discoverQueue[at]!.target)) at += 1;
    discoverQueue.splice(at, 0, item);
  }

  for (const t of targets) {
    const rec = stores.discovery.get(t.key)!;
    if (rec.status === 'DONE') continue;
    if (rec.totalPages === null) {
      enqueueDiscover({ target: t, page: 1 });
    } else {
      for (let p = 1; p <= rec.totalPages; p += 1) {
        if (!rec.donePages.includes(p)) enqueueDiscover({ target: t, page: p });
      }
    }
  }
  if (doFetch) {
    for (const c of stores.companies.values())
      if (c.status === 'DISCOVERED') companyQueue.push(c.id);
    for (const j of stores.jobs.values()) if (j.status === 'DISCOVERED') jobQueue.push(j.id);
  }

  if (priorityL1.size > 0) {
    for (const j of stores.jobs.values())
      if (j.status === 'FETCHED' && isPriorityJob(j.id)) priorityFetched += 1;
    const pendingPages = discoverQueue.filter((i) => isPriorityTarget(i.target)).length;
    log(
      'info',
      `priority L1 ${[...priorityL1].join(',')}: ${pendingPages} listing page(s) to walk first, ${priorityFetched}/${priorityTarget} priority jobs fetched; normal order resumes after ${priorityTarget}`,
    );
  }

  // ---- scheduler --------------------------------------------------------
  const inflight = new Set<Promise<void>>();
  const maxJobs = opts.maxJobs;

  function jobsAllowed(): boolean {
    if (maxJobs == null) return true;
    if (run.jobsFetchedThisRun + run.jobsInFlight >= maxJobs) {
      if (run.jobsFetchedThisRun >= maxJobs) run.maxJobsHit = true;
      return false;
    }
    return true;
  }

  // Discovery and detail fetches are interleaved: one listing page after every
  // DETAILS_PER_DISCOVERY detail tasks, so raw data accumulates from the start while
  // discovery keeps feeding the queues. Either side runs alone when the other is empty.
  const DETAILS_PER_DISCOVERY = 4;
  let detailsSinceDiscovery = 0;

  // Priority phase: until priorityTarget priority jobs are FETCHED, only priority jobs are
  // fetched (and priority discovery runs first). It ends early when no priority job is queued
  // and no priority discovery is left, so the normal order never stalls.
  let lastPriorityActive: boolean | null = null;
  function priorityActive(): boolean {
    const active = computePriorityActive();
    if (priorityL1.size > 0 && active !== lastPriorityActive) {
      lastPriorityActive = active;
      vlog(
        active
          ? `priority phase active (${priorityFetched}/${priorityTarget} priority jobs fetched)`
          : `priority phase over (${priorityFetched}/${priorityTarget} priority jobs fetched): normal order`,
      );
    }
    return active;
  }

  function computePriorityActive(): boolean {
    if (priorityL1.size === 0 || priorityFetched >= priorityTarget) return false;
    const discovering =
      doDiscover &&
      (run.priorityInFlight > 0 || discoverQueue.some((item) => isPriorityTarget(item.target)));
    return discovering || jobQueue.some(isPriorityJob);
  }

  function nextDetail(): Task | null {
    if (doFetch && companyQueue.length > 0) return companyTask(companyQueue.shift()!);
    if (doFetch && jobQueue.length > 0 && jobsAllowed()) {
      if (priorityActive()) {
        const at = jobQueue.findIndex(isPriorityJob);
        return at >= 0 ? jobTask(jobQueue.splice(at, 1)[0]!) : null;
      }
      return jobTask(jobQueue.shift()!);
    }
    return null;
  }

  function nextTask(): Task | null {
    const discoverReady = doDiscover && discoverQueue.length > 0;
    if (discoverReady && detailsSinceDiscovery >= DETAILS_PER_DISCOVERY) {
      detailsSinceDiscovery = 0;
      return discoverTask(discoverQueue.shift()!);
    }
    const detail = nextDetail();
    if (detail) {
      detailsSinceDiscovery += 1;
      return detail;
    }
    if (discoverReady) {
      detailsSinceDiscovery = 0;
      return discoverTask(discoverQueue.shift()!);
    }
    return null;
  }

  // Extraction errors carry the fetched page so a failure can be replayed offline.
  const errorContext = new WeakMap<
    object,
    { finalUrl: string; via?: string; snapshot: string | null; hint: string }
  >();

  function extractOrSnapshot<T>(
    kind: 'job' | 'company' | 'listing',
    id: string,
    fetched: { html: string; finalUrl: string; via?: 'http' | 'browser' },
    fn: () => T,
  ): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof Error) {
        const snapshot = deps.failureLog?.saveSnapshot(kind, id, fetched.html) ?? null;
        const extractor =
          kind === 'job'
            ? 'extractJobPage(html, finalUrl, id)'
            : kind === 'company'
              ? 'extractCompanyPage(html, finalUrl)'
              : 'extractListingPage(html)';
        errorContext.set(err, {
          finalUrl: fetched.finalUrl,
          via: fetched.via,
          snapshot,
          hint: `Replay: read the snapshot HTML and call ${extractor} (tools/seed/src/market). Compare against the live page to decide whether the extractor or the site changed.`,
        });
      }
      throw err;
    }
  }

  function reportFailure(task: Task, err: unknown, event: 'failure' | 'fatal' | 'throttled'): void {
    const sink = deps.failureLog;
    if (!sink) return;
    const info = task.describe();
    const ctx = err instanceof Error ? errorContext.get(err) : undefined;
    const code =
      err instanceof CrawlFailure
        ? err.code
        : err instanceof ThrottledError
          ? 'RATE_LIMITED'
          : err instanceof Error
            ? (/^([A-Z][A-Z_]{3,}):/.exec(err.message)?.[1] ?? err.name)
            : 'Error';
    const retryable =
      event === 'failure' && !(err instanceof CrawlFailure && err.code === 'JOB_NOT_FOUND');
    sink.record({
      event,
      kind: info.kind,
      id: info.id,
      url: info.url,
      finalUrl: ctx?.finalUrl,
      attempt: info.attempt,
      willRetry: retryable ? info.attempt < MAX_ATTEMPTS : false,
      code,
      message: errorMessage(err),
      stack:
        event === 'failure' && !(err instanceof CrawlFailure) && err instanceof Error
          ? err.stack
          : undefined,
      via: ctx?.via as 'http' | 'browser' | undefined,
      snapshot: ctx?.snapshot ?? undefined,
      hint: ctx?.hint,
    });
  }

  async function execute(task: Task): Promise<void> {
    if (task.kind === 'job') run.jobsInFlight += 1;
    if (task.priority) run.priorityInFlight += 1;
    const startedAt = Date.now();
    vlog(() => {
      const info = task.describe();
      return `task start: ${info.kind} ${info.id} attempt ${info.attempt}${task.priority ? ' [priority]' : ''} | queues discover=${discoverQueue.length} company=${companyQueue.length} job=${jobQueue.length} | in flight ${inflight.size}`;
    });
    try {
      await task.run();
      vlog(
        () =>
          `task done: ${task.describe().kind} ${task.describe().id} in ${Date.now() - startedAt}ms`,
      );
    } catch (err) {
      vlog(
        () =>
          `task ended with ${err instanceof Error ? err.constructor.name : 'error'} after ${Date.now() - startedAt}ms: ${errorMessage(err)}`,
      );
      if (err instanceof ThrottledError) {
        run.throttled += 1;
        reportFailure(task, err, 'throttled');
        task.requeue(true);
      } else if (abort.aborted) {
        // Interrupted: leave the item as it is so the next run picks it up again.
      } else if (err instanceof CrawlFailure && FATAL_CODES.has(err.code)) {
        fatal ??= err;
        reportFailure(task, err, 'fatal');
        log('fail', `${err.message} — stopping the run`);
      } else {
        reportFailure(task, err, 'failure');
        task.fail(err);
      }
    } finally {
      if (task.kind === 'job') run.jobsInFlight -= 1;
      if (task.priority) run.priorityInFlight -= 1;
      run.tasksCompleted += 1;
      if (run.tasksCompleted % PROGRESS_EVERY === 0) logProgressLine();
    }
  }

  while (true) {
    while (!abort.aborted && !fatal && inflight.size < Math.max(1, opts.concurrency)) {
      const task = nextTask();
      if (!task) break;
      const p: Promise<void> = execute(task).finally(() => inflight.delete(p));
      inflight.add(p);
    }
    if (inflight.size === 0) break;
    await Promise.race(inflight);
  }
  if (inflight.size > 0) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(inflight),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, DRAIN_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);
  }

  if (doAssets && !abort.aborted && !fatal) await runAssets();

  for (const store of Object.values(stores)) await (store as JsonlStore<unknown>).flush();

  return finish();

  // ======================================================================
  // reconcile: repair state from the files actually on disk
  // ======================================================================
  function reconcile(): void {
    const now = nowIso();
    // (1) DISCOVERED/FAILED with a raw file on disk are FETCHED.
    for (const job of [...stores.jobs.values()]) {
      if (
        (job.status === 'DISCOVERED' || job.status === 'FAILED') &&
        fs.existsSync(rawJobPath(job.id))
      ) {
        const co = readCompanyRefFromRawJob(rawJobPath(job.id));
        vlog(`reconcile: job ${job.id} was ${job.status} but its raw file exists -> FETCHED`);
        stores.jobs.set(job.id, {
          ...job,
          status: 'FETCHED',
          companyId: job.companyId ?? co?.id ?? null,
          companyUrl: job.companyUrl ?? co?.url ?? null,
          lastError: null,
          updatedAt: now,
        });
      }
    }
    for (const company of [...stores.companies.values()]) {
      if (
        (company.status === 'DISCOVERED' || company.status === 'FAILED') &&
        fs.existsSync(rawCompanyPath(company.id))
      ) {
        vlog(
          `reconcile: company ${company.id} was ${company.status} but its raw file exists -> FETCHED`,
        );
        stores.companies.set(company.id, {
          ...company,
          status: 'FETCHED',
          lastError: null,
          updatedAt: now,
        });
      }
    }
    // (2) FETCHED with a missing raw file are fetched again (exactly once).
    for (const job of [...stores.jobs.values()]) {
      if (job.status === 'FETCHED' && !fs.existsSync(rawJobPath(job.id))) {
        vlog(
          `reconcile: job ${job.id} is FETCHED but its raw file is missing -> DISCOVERED (re-fetch once)`,
        );
        stores.jobs.set(job.id, { ...job, status: 'DISCOVERED', attempts: 0, updatedAt: now });
      }
    }
    for (const company of [...stores.companies.values()]) {
      if (company.status === 'FETCHED' && !fs.existsSync(rawCompanyPath(company.id))) {
        vlog(
          `reconcile: company ${company.id} is FETCHED but its raw file is missing -> DISCOVERED (re-fetch once)`,
        );
        stores.companies.set(company.id, {
          ...company,
          status: 'DISCOVERED',
          attempts: 0,
          updatedAt: now,
        });
      }
    }
    // (3) FETCHED jobs whose company has no record queue that company.
    for (const job of stores.jobs.values()) {
      if (
        job.status === 'FETCHED' &&
        job.companyId &&
        job.companyUrl &&
        !stores.companies.has(job.companyId)
      ) {
        vlog(
          `reconcile: job ${job.id} has no record for company ${job.companyId} -> queued from ${job.companyUrl}`,
        );
        stores.companies.set(job.companyId, {
          id: job.companyId,
          url: job.companyUrl,
          status: 'DISCOVERED',
          attempts: 0,
          lastError: null,
          updatedAt: now,
        });
      }
    }
    // (4) Retry transient failures on every run unless told not to.
    if (!opts.skipFailed) {
      for (const job of [...stores.jobs.values()]) {
        if (job.status === 'FAILED') {
          vlog(`reconcile: retrying FAILED job ${job.id} (was: ${job.lastError ?? 'unknown'})`);
          stores.jobs.set(job.id, { ...job, status: 'DISCOVERED', attempts: 0, updatedAt: now });
        }
      }
      for (const company of [...stores.companies.values()]) {
        if (company.status === 'FAILED') {
          vlog(
            `reconcile: retrying FAILED company ${company.id} (was: ${company.lastError ?? 'unknown'})`,
          );
          stores.companies.set(company.id, {
            ...company,
            status: 'DISCOVERED',
            attempts: 0,
            updatedAt: now,
          });
        }
      }
      for (const [key, asset] of [...stores.assets.entries()]) {
        if (asset.status === 'FAILED')
          stores.assets.set(key, { ...asset, status: 'PENDING', error: undefined });
      }
    }
  }

  // ======================================================================
  // discovery mode probe
  // ======================================================================
  async function resolvePathsMode(): Promise<'first' | 'all'> {
    if (opts.paths !== 'auto') return opts.paths;
    const stored = stores.meta.get('pathsMode');
    if (stored === 'first' || stored === 'all') return stored;

    const byLeaf = new Map<number, CategoryTarget[]>();
    for (const t of deps.tree.targets('all')) {
      const list = byLeaf.get(t.l3) ?? [];
      list.push(t);
      byLeaf.set(t.l3, list);
    }
    const leaves = [...byLeaf.entries()]
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => a[0] - b[0])
      .slice(0, 3);

    let mode: 'first' | 'all' = 'first';
    for (const [, list] of leaves) {
      const totals: Array<number | null> = [];
      for (const t of list.slice(0, 2)) {
        const url = categoryListUrl(deps.baseUrl, t, 1);
        const page = await fetchWithThrottleRetry(url);
        totals.push(extractListingPage(page.html).reportedTotal);
      }
      if (totals[0] == null || totals[0] !== totals[1]) mode = 'all';
    }
    stores.meta.set('pathsMode', mode);
    log('info', `paths mode probe: using "${mode}" (${leaves.length} leaf/leaves compared)`);
    return mode;
  }

  async function fetchWithThrottleRetry(url: string) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await deps.fetcher.fetchHtml(url, 'listing');
      } catch (err) {
        if (err instanceof ThrottledError && attempt < 5 && !abort.aborted) continue;
        throw err;
      }
    }
  }

  // ======================================================================
  // tasks
  // ======================================================================
  function discoverTask(item: { target: CategoryTarget; page: number }): Task {
    const key = item.target.key;
    const attemptKey = `${key}:${item.page}`;
    return {
      kind: 'discover',
      describe: () => ({
        kind: 'listing',
        id: attemptKey,
        url: categoryListUrl(
          deps.baseUrl,
          item.target,
          item.page,
          stores.discovery.get(key)?.canonicalPath ?? null,
        ),
        attempt: (pageAttempts.get(attemptKey) ?? 0) + 1,
      }),
      priority: isPriorityTarget(item.target),
      requeue: (front) => (front ? discoverQueue.unshift(item) : enqueueDiscover(item)),
      fail: (err) => {
        if (err instanceof CrawlFailure && err.code === 'SELECTOR_DRIFT') {
          run.failedTargets += 1;
          log('fail', `target ${key}: ${err.message} — skipped for this run`);
          return;
        }
        const attempts = (pageAttempts.get(attemptKey) ?? 0) + 1;
        pageAttempts.set(attemptKey, attempts);
        if (attempts >= MAX_ATTEMPTS) {
          run.failedPages += 1;
          log(
            'fail',
            `target ${key} page ${item.page}: ${errorMessage(err)} — giving up for this run`,
          );
        } else {
          log(
            'warn',
            `target ${key} page ${item.page} failed (${attempts}/${MAX_ATTEMPTS}): ${errorMessage(err)}`,
          );
          enqueueDiscover(item);
        }
      },
      run: async () => {
        const before = stores.discovery.get(key)!;
        if (before.donePages.includes(item.page)) return;
        const url = categoryListUrl(deps.baseUrl, item.target, item.page, before.canonicalPath);
        const fetched = await deps.fetcher.fetchHtml(url, 'listing');
        const snapshotId = `${key.replace(/\//g, '-')}-p${item.page}`;
        const parsed = extractOrSnapshot('listing', snapshotId, fetched, () =>
          extractListingPage(fetched.html),
        );

        if (item.page === 1 && parsed.jobs.length === 0) {
          if (parsed.reportedTotal === 0) {
            stores.discovery.set(key, {
              ...before,
              status: 'DONE',
              canonicalPath: pathnameOf(fetched.finalUrl),
              totalPages: 1,
              reportedTotal: 0,
              donePages: [1],
              found: 0,
              updatedAt: nowIso(),
            });
            return;
          }
          extractOrSnapshot('listing', snapshotId, fetched, () => {
            throw new CrawlFailure('SELECTOR_DRIFT', `no job cards on page 1 of ${url}`);
          });
        }

        const clamped = parsed.currentPage != null && parsed.currentPage !== item.page;
        if (clamped) {
          log(
            'warn',
            `target ${key}: requested page ${item.page} but site returned ${parsed.currentPage}; treating page as done`,
          );
        } else {
          const now = nowIso();
          let created = 0;
          let retagged = 0;
          for (const job of parsed.jobs) {
            const known = stores.jobs.get(job.externalJobId);
            if (known) {
              if (!known.l1?.includes(item.target.l1)) {
                retagged += 1;
                const wasPriority = isPriorityJob(job.externalJobId);
                stores.jobs.set(job.externalJobId, {
                  ...known,
                  l1: [...(known.l1 ?? []), item.target.l1],
                });
                if (known.status === 'FETCHED' && !wasPriority && isPriorityJob(job.externalJobId))
                  priorityFetched += 1;
              }
              continue;
            }
            stores.jobs.set(job.externalJobId, {
              id: job.externalJobId,
              url: job.url,
              status: 'DISCOVERED',
              attempts: 0,
              lastError: null,
              companyId: null,
              companyUrl: null,
              l1: [item.target.l1],
              updatedAt: now,
            });
            created += 1;
            if (doFetch) jobQueue.push(job.externalJobId);
          }
          vlog(
            `discover ${key} page ${item.page}/${parsed.totalPages ?? '?'}: ${parsed.jobs.length} jobs on page, ${created} new, ${retagged} re-tagged with L1 ${item.target.l1}, ${parsed.jobs.length - created - retagged} already known (reported total ${parsed.reportedTotal ?? '?'})`,
          );
        }

        const cur = stores.discovery.get(key)!;
        const firstPageSeen = cur.totalPages === null;
        const totalPages = cur.totalPages ?? (item.page === 1 ? (parsed.totalPages ?? 1) : null);
        const donePages = cur.donePages.includes(item.page)
          ? cur.donePages
          : [...cur.donePages, item.page];
        const complete =
          totalPages !== null &&
          donePages.filter((p) => p >= 1 && p <= totalPages).length >= totalPages;
        stores.discovery.set(key, {
          ...cur,
          status: complete ? 'DONE' : 'WALKING',
          canonicalPath:
            cur.canonicalPath ?? (item.page === 1 ? pathnameOf(fetched.finalUrl) : null),
          totalPages,
          reportedTotal: cur.reportedTotal ?? (item.page === 1 ? parsed.reportedTotal : null),
          donePages,
          found: cur.found + (clamped ? 0 : parsed.jobs.length),
          updatedAt: nowIso(),
        });
        vlog(
          `discover ${key}: cursor ${donePages.length}/${totalPages ?? '?'} pages, status ${complete ? 'DONE' : 'WALKING'}, found ${cur.found + (clamped ? 0 : parsed.jobs.length)}`,
        );
        if (firstPageSeen && item.page === 1 && totalPages !== null) {
          vlog(`discover ${key}: queued pages 2..${totalPages}`);
          for (let p = 2; p <= totalPages; p += 1) {
            if (!donePages.includes(p)) enqueueDiscover({ target: item.target, page: p });
          }
        }
      },
    };
  }

  function jobTask(id: string): Task {
    return {
      kind: 'job',
      describe: () => {
        const rec = stores.jobs.get(id)!;
        return { kind: 'job', id, url: rec.url, attempt: rec.attempts + 1 };
      },
      requeue: (front) => (front ? jobQueue.unshift(id) : jobQueue.push(id)),
      fail: (err) => {
        const rec = stores.jobs.get(id)!;
        if (err instanceof CrawlFailure && err.code === 'JOB_NOT_FOUND') {
          stores.jobs.set(id, { ...rec, status: 'REMOVED', lastError: null, updatedAt: nowIso() });
          return;
        }
        const attempts = rec.attempts + 1;
        const failed = attempts >= MAX_ATTEMPTS;
        stores.jobs.set(id, {
          ...rec,
          status: failed ? 'FAILED' : 'DISCOVERED',
          attempts,
          lastError: errorMessage(err),
          updatedAt: nowIso(),
        });
        log(
          failed ? 'fail' : 'warn',
          `job ${id} (${attempts}/${MAX_ATTEMPTS}): ${errorMessage(err)}`,
        );
        if (!failed) jobQueue.push(id);
      },
      run: async () => {
        const rec = stores.jobs.get(id)!;
        if (rec.status !== 'DISCOVERED') return;
        const file = rawJobPath(id);
        if (fs.existsSync(file)) {
          const co = readCompanyRefFromRawJob(file);
          stores.jobs.set(id, {
            ...rec,
            status: 'FETCHED',
            companyId: rec.companyId ?? co?.id ?? null,
            companyUrl: rec.companyUrl ?? co?.url ?? null,
            lastError: null,
            updatedAt: nowIso(),
          });
          vlog(
            `job ${id}: raw file already exists, marked FETCHED without a request (company ${co?.id ?? 'unknown'})`,
          );
          queueCompany(co?.id ?? null, co?.url ?? null);
          return;
        }
        const fetched = await deps.fetcher.fetchHtml(rec.url, 'job');
        const extracted = extractOrSnapshot('job', id, fetched, () =>
          extractJobPage(fetched.html, fetched.finalUrl, id, nowIso()),
        );
        if ('removed' in extracted) {
          vlog(`job ${id}: page is gone (redirected to ${fetched.finalUrl}), marked REMOVED`);
          stores.jobs.set(id, { ...rec, status: 'REMOVED', lastError: null, updatedAt: nowIso() });
          return;
        }
        const written = writeJsonIfAbsent(file, extracted);
        vlog(
          () =>
            `job ${id}: extracted "${extracted.title}" | company ${extracted.externalCompanyId} | salary ${extracted.salaryText ?? '-'} | ${extracted.skillsRequired.length + extracted.skillsPreferred.length} skills | ${extracted.categoryPaths.length} category path(s) | raw ${written ? 'written' : 'already present, kept'}`,
        );
        stores.jobs.set(id, {
          ...rec,
          status: 'FETCHED',
          lastError: null,
          companyId: extracted.externalCompanyId,
          companyUrl: extracted.companyProfileUrl,
          updatedAt: nowIso(),
        });
        run.jobsFetchedThisRun += 1;
        if (isPriorityJob(id)) priorityFetched += 1;
        queueCompany(extracted.externalCompanyId, extracted.companyProfileUrl);
        vlog(
          `job ${id}: FETCHED (${run.jobsFetchedThisRun} this run${priorityL1.size > 0 ? `, priority ${priorityFetched}/${priorityTarget}` : ''})`,
        );
      },
    };
  }

  function queueCompany(id: string | null, url: string | null): void {
    if (!id || !url || stores.companies.has(id)) return;
    stores.companies.set(id, {
      id,
      url,
      status: 'DISCOVERED',
      attempts: 0,
      lastError: null,
      updatedAt: nowIso(),
    });
    if (doFetch) companyQueue.push(id);
  }

  function companyTask(id: string): Task {
    return {
      kind: 'company',
      describe: () => {
        const rec = stores.companies.get(id)!;
        return { kind: 'company', id, url: rec.url, attempt: rec.attempts + 1 };
      },
      requeue: (front) => (front ? companyQueue.unshift(id) : companyQueue.push(id)),
      fail: (err) => {
        const rec = stores.companies.get(id)!;
        const attempts = rec.attempts + 1;
        const failed = attempts >= MAX_ATTEMPTS;
        stores.companies.set(id, {
          ...rec,
          status: failed ? 'FAILED' : 'DISCOVERED',
          attempts,
          lastError: errorMessage(err),
          updatedAt: nowIso(),
        });
        log(
          failed ? 'fail' : 'warn',
          `company ${id} (${attempts}/${MAX_ATTEMPTS}): ${errorMessage(err)}`,
        );
        if (!failed) companyQueue.push(id);
      },
      run: async () => {
        const rec = stores.companies.get(id)!;
        if (rec.status !== 'DISCOVERED') return;
        const file = rawCompanyPath(id);
        if (fs.existsSync(file)) {
          vlog(`company ${id}: raw file already exists, marked FETCHED without a request`);
          stores.companies.set(id, {
            ...rec,
            status: 'FETCHED',
            lastError: null,
            updatedAt: nowIso(),
          });
          return;
        }
        const fetched = await deps.fetcher.fetchHtml(rec.url, 'company');
        const extracted = extractOrSnapshot('company', id, fetched, () =>
          extractCompanyPage(fetched.html, fetched.finalUrl, nowIso()),
        );
        const written = writeJsonIfAbsent(file, extracted);
        vlog(
          () =>
            `company ${id}: extracted "${extracted.name}" | size ${extracted.sizeText ?? '-'} | ${extracted.industries.length} industries | logo ${extracted.logoUrl ? 'yes' : 'no'} | raw ${written ? 'written' : 'already present, kept'}`,
        );
        stores.companies.set(id, {
          ...rec,
          status: 'FETCHED',
          lastError: null,
          updatedAt: nowIso(),
        });
      },
    };
  }

  // ======================================================================
  // assets (logos / covers)
  // ======================================================================
  async function runAssets(): Promise<void> {
    const work: Array<{ key: string; companyId: string; kind: 'logo' | 'cover'; url: string }> = [];
    for (const company of stores.companies.values()) {
      if (company.status !== 'FETCHED') continue;
      let raw: { logoUrl?: unknown; coverUrl?: unknown };
      try {
        raw = JSON.parse(fs.readFileSync(rawCompanyPath(company.id), 'utf8')) as typeof raw;
      } catch {
        continue;
      }
      for (const kind of ['logo', 'cover'] as const) {
        const url = kind === 'logo' ? raw.logoUrl : raw.coverUrl;
        if (typeof url === 'string' && url)
          work.push({ key: `${company.id}:${kind}`, companyId: company.id, kind, url });
      }
    }

    const spacing = deps.assetSpacingMs ?? 300;
    const throttleWait = deps.assetThrottleWaitMs ?? 10_000;
    let nextAllowed = 0;
    const paceDownload = async () => {
      const at = Math.max(Date.now(), nextAllowed);
      nextAllowed = at + spacing;
      await sleep(at - Date.now());
    };

    const assetFile = (companyId: string, kind: string, ext: string) =>
      path.join(dirs.assets, companyId, `${kind}.${ext}`);
    const findExisting = (companyId: string, kind: string): string | null => {
      for (const ext of ['jpg', 'png', 'webp']) {
        const f = assetFile(companyId, kind, ext);
        if (fs.existsSync(f)) return f;
      }
      return null;
    };
    const record = (key: string, body: Buffer, file: string, sourceUrl: string): boolean => {
      const image = detectImage(body);
      if (!image || body.length < 1 || body.length > IMAGE_MAX_BYTES) {
        stores.assets.set(key, {
          status: 'FAILED',
          sourceUrl,
          error: 'not a JPEG/PNG/WebP image within 2 MiB',
        });
        return false;
      }
      stores.assets.set(key, {
        status: 'OK',
        sourceUrl,
        path: file,
        mimeType: image.mimeType,
        sizeBytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
      });
      return true;
    };

    const processItem = async (item: (typeof work)[number]): Promise<void> => {
      const existing = stores.assets.get(item.key);
      if (existing?.status === 'FAILED' && opts.skipFailed) return;
      const onDisk = findExisting(item.companyId, item.kind);
      if (existing?.status === 'OK' && existing.path && fs.existsSync(existing.path)) {
        vlog(`asset ${item.key}: already stored at ${existing.path}, skipped`);
        return;
      }
      if (onDisk) {
        vlog(`asset ${item.key}: file exists at ${onDisk}, re-validated without downloading`);
        record(item.key, fs.readFileSync(onDisk), onDisk, item.url);
        return;
      }
      let lastError = 'download failed';
      for (let attempt = 0; attempt < MAX_ATTEMPTS && !abort.aborted; attempt += 1) {
        await paceDownload();
        try {
          vlog(`asset ${item.key}: download attempt ${attempt + 1}/${MAX_ATTEMPTS} ${item.url}`);
          const res = await deps.assets.download(item.url);
          vlog(
            `asset ${item.key}: HTTP ${res.status}, ${res.body.length} bytes, ${res.contentType ?? 'no content-type'}`,
          );
          if (res.status === 429) {
            lastError = 'HTTP 429';
            await sleep(throttleWait);
            continue;
          }
          if (res.status !== 200) {
            lastError = `HTTP ${res.status}`;
            break;
          }
          const image = detectImage(res.body);
          if (!image || res.body.length < 1 || res.body.length > IMAGE_MAX_BYTES) {
            stores.assets.set(item.key, {
              status: 'FAILED',
              sourceUrl: item.url,
              error: 'not a JPEG/PNG/WebP image within 2 MiB',
            });
            return;
          }
          const file = assetFile(item.companyId, item.kind, image.extension);
          writeBufferIfAbsent(file, res.body);
          record(item.key, fs.readFileSync(file), file, item.url);
          return;
        } catch (err) {
          lastError = errorMessage(err);
        }
      }
      if (!abort.aborted) {
        stores.assets.set(item.key, { status: 'FAILED', sourceUrl: item.url, error: lastError });
        deps.failureLog?.record({
          event: 'asset_failure',
          kind: 'asset',
          id: item.key,
          url: item.url,
          message: lastError ?? 'unknown',
        });
      }
    };

    const queue = [...work];
    const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
      while (!abort.aborted) {
        const item = queue.shift();
        if (!item) return;
        await processItem(item);
      }
    });
    await Promise.all(workers);
  }

  // ======================================================================
  // reporting
  // ======================================================================
  function countJobs() {
    const c = { DISCOVERED: 0, FETCHED: 0, REMOVED: 0, FAILED: 0 };
    for (const j of stores.jobs.values()) c[j.status] += 1;
    return c;
  }
  function countCompanies() {
    const c = { DISCOVERED: 0, FETCHED: 0, FAILED: 0 };
    for (const j of stores.companies.values()) c[j.status] += 1;
    return c;
  }
  function countAssets() {
    const c = { OK: 0, FAILED: 0, PENDING: 0 };
    for (const a of stores.assets.values()) c[a.status] += 1;
    return c;
  }

  function printResumeBanner(selected: CategoryTarget[]): void {
    const jobs = countJobs();
    const companies = countCompanies();
    const done = selected.filter((t) => stores.discovery.get(t.key)?.status === 'DONE').length;
    log(
      'info',
      `resuming: discovery ${done}/${selected.length} targets, ` +
        `jobs fetched ${jobs.FETCHED}/${stores.jobs.size} (removed ${jobs.REMOVED}, retrying failed ${jobs.FAILED}), ` +
        `companies fetched ${companies.FETCHED}/${stores.companies.size}, assets ok ${countAssets().OK}`,
    );
  }

  function logProgressLine(): void {
    const jobs = countJobs();
    const companies = countCompanies();
    let pagesDone = 0;
    let pagesTotal = 0;
    for (const t of targets) {
      const rec = stores.discovery.get(t.key);
      if (!rec) continue;
      pagesDone += rec.donePages.length;
      pagesTotal += rec.totalPages ?? 1;
    }
    const extra = deps.progressInfo ? `, ${deps.progressInfo()}` : '';
    log(
      'info',
      `progress  discoverPages ${pagesDone}/${pagesTotal}, jobs ${jobs.FETCHED}/${stores.jobs.size}, ` +
        `companies ${companies.FETCHED}/${stores.companies.size}, failed ${jobs.FAILED + companies.FAILED}, ` +
        `removed ${jobs.REMOVED}${extra}`,
    );
  }

  function finish(): EngineResult {
    const jobs = countJobs();
    const companies = countCompanies();
    const assets = countAssets();
    const selected = targets.map((t) => stores.discovery.get(t.key)!).filter(Boolean);
    const targetsDone = selected.filter((r) => r.status === 'DONE').length;

    const pendingDiscover = doDiscover ? selected.length - targetsDone : 0;
    const pendingFetch = doFetch ? jobs.DISCOVERED + companies.DISCOVERED : 0;
    const failures =
      (doFetch ? jobs.FAILED + companies.FAILED : 0) +
      (doAssets ? assets.FAILED : 0) +
      run.failedPages;

    const counters: Record<string, number> = {
      targetsTotal: selected.length,
      targetsDone,
      targetsFailed: run.failedTargets,
      jobsDiscovered: stores.jobs.size,
      jobsFetched: jobs.FETCHED,
      jobsRemoved: jobs.REMOVED,
      jobsFailed: jobs.FAILED,
      jobsPending: jobs.DISCOVERED,
      jobsFetchedThisRun: run.jobsFetchedThisRun,
      companiesDiscovered: stores.companies.size,
      companiesFetched: companies.FETCHED,
      companiesFailed: companies.FAILED,
      companiesPending: companies.DISCOVERED,
      assetsOk: assets.OK,
      assetsFailed: assets.FAILED,
      throttled: run.throttled,
    };

    const stoppedEarly = abort.aborted || fatal !== null;
    let exitCode: 0 | 2 | 3;
    if (stoppedEarly) exitCode = 2;
    else if (run.maxJobsHit && pendingFetch > 0) exitCode = 2;
    else if (failures > 0 || run.failedTargets > 0 || pendingDiscover > 0 || pendingFetch > 0)
      exitCode = 3;
    else exitCode = 0;

    const lines = [
      `targets done ${targetsDone}/${selected.length}` +
        (run.failedTargets > 0 ? ` (${run.failedTargets} skipped after errors)` : ''),
      `jobs fetched ${jobs.FETCHED}/${stores.jobs.size}  removed ${jobs.REMOVED}  failed ${jobs.FAILED}  pending ${jobs.DISCOVERED}`,
      `companies fetched ${companies.FETCHED}/${stores.companies.size}  failed ${companies.FAILED}  pending ${companies.DISCOVERED}`,
      `assets ok ${assets.OK}  failed ${assets.FAILED}`,
      `throttled responses ${run.throttled}`,
    ];
    const byL1 = new Map<number, { found: number; reported: number }>();
    const flagged: string[] = [];
    for (const rec of selected) {
      if (rec.status !== 'DONE') continue;
      const l1 = Number(rec.key.split('/')[0]);
      const agg = byL1.get(l1) ?? { found: 0, reported: 0 };
      agg.found += rec.found;
      agg.reported += rec.reportedTotal ?? 0;
      byL1.set(l1, agg);
      if (rec.reportedTotal && rec.found < rec.reportedTotal * 0.98) {
        flagged.push(`${rec.key} found ${rec.found}/${rec.reportedTotal}`);
      }
    }
    for (const [l1, agg] of byL1) {
      lines.push(
        `L1 ${l1} (${deps.tree.nodes.get(l1)?.name ?? '?'}): found ${agg.found} / reported ${agg.reported}`,
      );
    }
    if (flagged.length > 0) {
      lines.push(
        `coverage shortfall > 2% on ${flagged.length} target(s): ${flagged.slice(0, 10).join('; ')}`,
      );
    }
    logBanner('crawl summary', lines);
    if (exitCode === 2 || exitCode === 3) log('info', 'Re-run the same command to continue.');
    return { exitCode, counters };
  }
}
