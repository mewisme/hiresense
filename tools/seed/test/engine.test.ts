import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type { FailureEntry } from '../src/market/failure-log.js';
import { setLogSink, setVerbose } from '../src/log.js';
import { AbortHandle } from '../src/market/abort.js';
import { parseCategoryTree, type ParsedCategoryTree } from '../src/market/categories.js';
import {
  runEngine,
  type AssetRecord,
  type CompanyRecord,
  type DiscoveryRecord,
  type EngineOptions,
  type JobRecord,
} from '../src/market/engine.js';
import { CrawlFailure, ThrottledError } from '../src/market/failure.js';
import { JsonlStore, acquireRunLock } from '../src/market/state-store.js';
import { categoryListUrl } from '../src/market/topcv-urls.js';
import { COMPANY_URL, fixture } from './helpers.js';

const BASE = 'https://www.topcv.vn';
const JOB_HTML = fixture('topcv-job-2271064.html');
const COMPANY_HTML = fixture('topcv-company-245613.html');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(32, 1)]);

// ---- fake site ---------------------------------------------------------------

function makeListingHtml(opts: {
  page: number;
  totalPages: number;
  ids: string[];
  reportedTotal: number;
}): string {
  const cards = opts.ids
    .map(
      (id) =>
        `<div class="job-item-search-result" data-job-id="${id}"><a href="${BASE}/viec-lam/x/${id}.html?ta_source=list">job ${id}</a></div>`,
    )
    .join('');
  return (
    `<html><head><title>Tuyển dụng ${opts.reportedTotal} việc làm X</title></head><body>` +
    `<span id="job-listing-paginate-text"><span>${opts.page}&nbsp;</span>/&nbsp;${opts.totalPages} trang</span>` +
    `${cards}</body></html>`
  );
}

/** 2 L1 / 3 distinct leaves; padded with childless L1 nodes to satisfy the >=100 node check. */
function makeTree(extraPaths: Array<[number, number, number]> = []) {
  const nodes: Array<{ id: number; name: string; level: number; children_ids: number[] }> = [
    { id: 1, name: 'One', level: 1, children_ids: [10] },
    { id: 2, name: 'Two', level: 1, children_ids: [20] },
    { id: 10, name: 'Ten', level: 2, children_ids: [100, 101] },
    { id: 20, name: 'Twenty', level: 2, children_ids: [200] },
    { id: 100, name: 'L100', level: 3, children_ids: [] },
    { id: 101, name: 'L101', level: 3, children_ids: [] },
    { id: 200, name: 'L200', level: 3, children_ids: [] },
  ];
  for (const [l1, l2, l3] of extraPaths) {
    const l1n = nodes.find((n) => n.id === l1)!;
    const l2n = nodes.find((n) => n.id === l2)!;
    if (!l1n.children_ids.includes(l2)) l1n.children_ids.push(l2);
    if (!l2n.children_ids.includes(l3)) l2n.children_ids.push(l3);
  }
  for (let i = 0; i < 100; i += 1)
    nodes.push({ id: 1000 + i, name: `f${i}`, level: 1, children_ids: [] });
  return parseCategoryTree({ data: { list_categories: nodes } });
}

interface Listing {
  pages: string[][];
  reportedTotal?: number;
}

type Hook = (url: string, kind: string, call: number) => void | Promise<void>;

interface Fake {
  calls: Array<{ url: string; kind: string }>;
  fetcher: {
    fetchHtml(
      url: string,
      kind: 'job' | 'company' | 'listing',
    ): Promise<{ status: number; html: string; finalUrl: string }>;
  };
  urls(kind: string): string[];
}

function makeFake(listings: Record<string, Listing>, hook?: Hook): Fake {
  const calls: Array<{ url: string; kind: string }> = [];
  let count = 0;
  return {
    calls,
    fetcher: {
      async fetchHtml(url: string, kind: 'job' | 'company' | 'listing') {
        calls.push({ url, kind });
        count += 1;
        await hook?.(url, kind, count);
        if (kind === 'listing') {
          const m = url.match(/cr(\d+)cb(\d+)cl(\d+)(?:\?page=(\d+))?/)!;
          const key = `${m[1]}/${m[2]}/${m[3]}`;
          const listing = listings[key];
          if (!listing) throw new Error(`unexpected listing ${url}`);
          const page = m[4] ? Number(m[4]) : 1;
          const ids = listing.pages[Math.min(page, listing.pages.length) - 1]!;
          return {
            status: 200,
            finalUrl: url.split('?')[0]! + (page > 1 ? `?page=${page}` : ''),
            html: makeListingHtml({
              page: Math.min(page, listing.pages.length),
              totalPages: listing.pages.length,
              ids,
              reportedTotal: listing.reportedTotal ?? listing.pages.flat().length,
            }),
          };
        }
        if (kind === 'job') return { status: 200, finalUrl: url, html: JOB_HTML };
        return { status: 200, finalUrl: url, html: COMPANY_HTML };
      },
    },
    urls(kind: string) {
      return calls.filter((c) => c.kind === kind).map((c) => c.url);
    },
  };
}

const LISTINGS: Record<string, Listing> = {
  '1/10/100': {
    pages: [
      ['1001', '1002', '5000'],
      ['1003', '1004'],
    ],
  },
  '1/10/101': { pages: [['1101', '1102']] },
  '2/20/200': { pages: [['2001', '2002'], ['2003', '5000'], ['2004']] },
};
const DISTINCT_IDS = new Set(Object.values(LISTINGS).flatMap((l) => l.pages.flat()));

// ---- environment ---------------------------------------------------------------

interface Env {
  root: string;
  dirs: { rawJobs: string; rawCompanies: string; assets: string };
  stores: {
    discovery: JsonlStore<DiscoveryRecord>;
    jobs: JsonlStore<JobRecord>;
    companies: JsonlStore<CompanyRecord>;
    assets: JsonlStore<AssetRecord>;
    meta: JsonlStore<string>;
  };
}

async function openStores(root: string) {
  const state = path.join(root, 'state');
  return {
    discovery: await JsonlStore.open<DiscoveryRecord>(path.join(state, 'discovery.jsonl')),
    jobs: await JsonlStore.open<JobRecord>(path.join(state, 'jobs.jsonl')),
    companies: await JsonlStore.open<CompanyRecord>(path.join(state, 'companies.jsonl')),
    assets: await JsonlStore.open<AssetRecord>(path.join(state, 'assets.jsonl')),
    meta: await JsonlStore.open<string>(path.join(state, 'meta.jsonl')),
  };
}

async function makeEnv(): Promise<Env> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-engine-'));
  const dirs = {
    rawJobs: path.join(root, 'raw', 'jobs'),
    rawCompanies: path.join(root, 'raw', 'companies'),
    assets: path.join(root, 'assets'),
  };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  return { root, dirs, stores: await openStores(root) };
}

/** Re-open every store from disk, as a fresh process would. */
async function reopen(env: Env): Promise<Env> {
  for (const store of Object.values(env.stores)) await (store as JsonlStore<unknown>).flush();
  return { ...env, stores: await openStores(env.root) };
}

const DEFAULT_OPTS: EngineOptions = {
  stage: 'all',
  concurrency: 2,
  paths: 'first',
  skipFailed: false,
};

function exec(
  env: Env,
  fake: Fake,
  opts: Partial<EngineOptions> = {},
  extra: {
    abort?: AbortHandle;
    tree?: ParsedCategoryTree;
    assets?: (url: string) => Promise<{ status: number; body: Buffer; contentType: string | null }>;
  } = {},
) {
  return runEngine(
    {
      baseUrl: BASE,
      fetcher: fake.fetcher,
      assets: {
        download:
          extra.assets ?? (async () => ({ status: 200, body: PNG, contentType: 'image/png' })),
      },
      stores: env.stores,
      tree: extra.tree ?? makeTree(),
      dirs: env.dirs,
      abort: extra.abort ?? new AbortHandle(),
      now: () => new Date('2026-11-16T00:00:00.000Z'),
      assetSpacingMs: 0,
      assetThrottleWaitMs: 0,
    },
    { ...DEFAULT_OPTS, ...opts },
  );
}

function jobUrl(id: string): string {
  return `${BASE}/viec-lam/x/${id}.html`;
}

function listingUrlsDone(env: Env): Set<string> {
  const done = new Set<string>();
  for (const rec of env.stores.discovery.values()) {
    const [l1, l2, l3] = rec.key.split('/').map(Number) as [number, number, number];
    for (const page of rec.donePages) {
      done.add(categoryListUrl(BASE, { l1, l2, l3 }, page, rec.canonicalPath));
    }
  }
  return done;
}

function jsonlKeys(file: string): string[] {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => (JSON.parse(l) as { k: string }).k);
}

// ---- tests -------------------------------------------------------------------

test('(a) a full run discovers, fetches and finishes with exit code 0', async () => {
  const env = await makeEnv();
  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake);
  assert.equal(result.exitCode, 0);

  for (const rec of env.stores.discovery.values()) assert.equal(rec.status, 'DONE');
  assert.equal(env.stores.discovery.size, 3);
  assert.equal(env.stores.jobs.size, DISTINCT_IDS.size);
  for (const id of DISTINCT_IDS) {
    assert.equal(env.stores.jobs.get(id)?.status, 'FETCHED', id);
    assert.ok(fs.existsSync(path.join(env.dirs.rawJobs, `${id}.json`)), `raw job ${id}`);
  }
  assert.equal(env.stores.discovery.get('2/20/200')?.found, 5);
  assert.equal(env.stores.discovery.get('2/20/200')?.reportedTotal, 5);
  assert.equal(env.stores.discovery.get('1/10/100')?.canonicalPath, '/tim-viec-lam-x-cr1cb10cl100');

  // One shared company, fetched once, with its logo stored.
  assert.equal(env.stores.companies.get('245613')?.status, 'FETCHED');
  assert.equal(fake.urls('company').length, 1);
  assert.equal(env.stores.assets.get('245613:logo')?.status, 'OK');
  assert.ok(fs.existsSync(path.join(env.dirs.assets, '245613', 'logo.png')));

  // Every job page was requested exactly once, and each id is one last-wins key.
  const jobCalls = fake.urls('job');
  assert.equal(jobCalls.length, DISTINCT_IDS.size);
  assert.equal(new Set(jobCalls).size, jobCalls.length);
  await env.stores.jobs.flush();
  const keys = jsonlKeys(path.join(env.root, 'state', 'jobs.jsonl'));
  assert.equal(new Set(keys).size, DISTINCT_IDS.size);

  // Listing pages: 2 + 1 + 3 requests, page 1 first via the default path.
  assert.equal(fake.urls('listing').length, 6);
});

test('(b) a crash mid-run followed by the same command never repeats completed work', async () => {
  let env = await makeEnv();
  const abort = new AbortHandle();
  const crashing = makeFake(LISTINGS, (_u, _k, call) => {
    if (call === 7) abort.abort();
  });
  const first = await exec(env, crashing, {}, { abort });
  assert.equal(first.exitCode, 2);

  env = await reopen(env);
  const completedJobs = [...env.stores.jobs.values()]
    .filter((j) => j.status === 'FETCHED')
    .map((j) => j.id);
  const completedListings = listingUrlsDone(env);
  assert.ok(completedJobs.length > 0 || completedListings.size > 0, 'some work was persisted');
  const completedCompanies = [...env.stores.companies.values()].filter(
    (c) => c.status === 'FETCHED',
  );

  const fake = makeFake(LISTINGS);
  const second = await exec(env, fake);
  assert.equal(second.exitCode, 0);
  const requested = new Set(fake.calls.map((c) => c.url));
  for (const id of completedJobs) assert.ok(!requested.has(jobUrl(id)), `job ${id} re-fetched`);
  for (const url of completedListings) assert.ok(!requested.has(url), `listing ${url} re-fetched`);
  for (const c of completedCompanies) assert.ok(!requested.has(c.url), 'company re-fetched');
  for (const id of DISTINCT_IDS) assert.equal(env.stores.jobs.get(id)?.status, 'FETCHED', id);
});

test('(c) an existing raw file is never overwritten or re-requested', async () => {
  const env = await makeEnv();
  const sentinel = path.join(env.dirs.rawJobs, '1001.json');
  fs.writeFileSync(sentinel, '{"sentinel":true}');
  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake);
  assert.equal(result.exitCode, 0);
  assert.equal(fs.readFileSync(sentinel, 'utf8'), '{"sentinel":true}');
  assert.ok(!fake.urls('job').includes(jobUrl('1001')));
  assert.equal(env.stores.jobs.get('1001')?.status, 'FETCHED');
});

test('(d) a torn last line in jobs.jsonl is ignored and the run completes', async () => {
  let env = await makeEnv();
  const abort = new AbortHandle();
  await exec(
    env,
    makeFake(LISTINGS, (_u, _k, call) => {
      if (call === 9) abort.abort();
    }),
    {},
    { abort },
  );
  for (const store of Object.values(env.stores)) await (store as JsonlStore<unknown>).flush();

  const file = path.join(env.root, 'state', 'jobs.jsonl');
  fs.appendFileSync(file, '{"k":"9999","v":{"id":"99');
  env = await reopen(env);
  assert.equal(env.stores.jobs.has('9999'), false);

  const result = await exec(env, makeFake(LISTINGS));
  assert.equal(result.exitCode, 0);
  assert.equal(env.stores.jobs.has('9999'), false);
  await env.stores.jobs.flush();
  for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    assert.doesNotThrow(() => JSON.parse(line), 'every line is valid JSON after repair');
  }
});

test('(e) reconcile re-fetches a FETCHED job whose raw file vanished, and queues missing companies', async () => {
  let env = await makeEnv();
  await exec(env, makeFake(LISTINGS));
  fs.rmSync(path.join(env.dirs.rawJobs, '1002.json'));
  env = await reopen(env);
  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake);
  assert.equal(result.exitCode, 0);
  assert.deepEqual(fake.urls('job'), [jobUrl('1002')]);
  assert.ok(fs.existsSync(path.join(env.dirs.rawJobs, '1002.json')));
  assert.equal(env.stores.jobs.get('1002')?.status, 'FETCHED');

  // A FETCHED job whose company has no record gets that company queued from companyUrl.
  const fresh = await makeEnv();
  fs.writeFileSync(
    path.join(fresh.dirs.rawJobs, '777.json'),
    JSON.stringify({ externalCompanyId: '245613', companyProfileUrl: COMPANY_URL }),
  );
  fresh.stores.jobs.set('777', {
    id: '777',
    url: jobUrl('777'),
    status: 'FETCHED',
    attempts: 0,
    lastError: null,
    companyId: '245613',
    companyUrl: COMPANY_URL,
    updatedAt: 'x',
  });
  const freshFake = makeFake({});
  const freshResult = await exec(fresh, freshFake, { stage: 'fetch' });
  assert.equal(freshResult.exitCode, 0);
  assert.deepEqual(freshFake.urls('company'), [COMPANY_URL]);
  assert.deepEqual(freshFake.urls('job'), []);
  assert.ok(fs.existsSync(path.join(fresh.dirs.rawCompanies, '245613.json')));
});

test('(f) throttling does not consume attempts; repeated failures end FAILED and are retried on re-run', async () => {
  // Throttled twice, then success: attempts stay 0.
  const env1 = await makeEnv();
  let throttles = 0;
  const throttled = makeFake(LISTINGS, (url, kind) => {
    if (kind === 'job' && url === jobUrl('1001') && throttles < 2) {
      throttles += 1;
      throw new ThrottledError(15_000);
    }
  });
  const r1 = await exec(env1, throttled);
  assert.equal(r1.exitCode, 0);
  assert.equal(env1.stores.jobs.get('1001')?.status, 'FETCHED');
  assert.equal(env1.stores.jobs.get('1001')?.attempts, 0);
  assert.equal(r1.counters.throttled, 2);

  // Three PARSE_FAILED results: FAILED and exit code 3.
  let env2 = await makeEnv();
  const failing = makeFake(LISTINGS, (url, kind) => {
    if (kind === 'job' && url === jobUrl('1002')) throw new CrawlFailure('PARSE_FAILED', 'boom');
  });
  const r2 = await exec(env2, failing);
  assert.equal(r2.exitCode, 3);
  assert.equal(env2.stores.jobs.get('1002')?.status, 'FAILED');
  assert.equal(env2.stores.jobs.get('1002')?.attempts, 3);
  assert.match(env2.stores.jobs.get('1002')?.lastError ?? '', /PARSE_FAILED/);
  assert.equal(failing.urls('job').filter((u) => u === jobUrl('1002')).length, 3);

  // --skip-failed leaves it alone.
  env2 = await reopen(env2);
  const skipFake = makeFake(LISTINGS);
  const skipped = await exec(env2, skipFake, { skipFailed: true });
  assert.equal(skipped.exitCode, 3);
  assert.equal(env2.stores.jobs.get('1002')?.status, 'FAILED');
  assert.ok(!skipFake.urls('job').includes(jobUrl('1002')));

  // The default re-run retries it.
  env2 = await reopen(env2);
  const retryFake = makeFake(LISTINGS);
  const retried = await exec(env2, retryFake);
  assert.equal(retried.exitCode, 0);
  assert.equal(env2.stores.jobs.get('1002')?.status, 'FETCHED');
  assert.deepEqual(retryFake.urls('job'), [jobUrl('1002')]);
});

test('(g) the paths probe picks "all" when paths of a leaf disagree, persists it, and never re-probes', async () => {
  const tree = makeTree([[2, 20, 100]]); // leaf 100 now has two root paths: 1/10/100 and 2/20/100
  const listings: Record<string, Listing> = {
    '1/10/100': { pages: [['1']], reportedTotal: 5 },
    '2/20/100': { pages: [['2']], reportedTotal: 7 },
    '1/10/101': { pages: [['3']] },
    '2/20/200': { pages: [['4']] },
  };
  let env = await makeEnv();
  const fake = makeFake(listings);
  const result = await exec(env, fake, { paths: 'auto', stage: 'discover' }, { tree });
  assert.equal(result.exitCode, 0);
  assert.equal(env.stores.meta.get('pathsMode'), 'all');
  assert.equal(env.stores.discovery.size, 4);
  assert.ok(env.stores.discovery.has('2/20/100'));

  env = await reopen(env);
  assert.equal(env.stores.meta.get('pathsMode'), 'all');
  const again = makeFake(listings);
  const second = await exec(env, again, { paths: 'auto', stage: 'discover' }, { tree });
  assert.equal(second.exitCode, 0);
  assert.equal(again.calls.length, 0, 'no probe and no repeated discovery');

  // Equal totals: first-path mode.
  const equal = await makeEnv();
  const equalListings = { ...listings, '2/20/100': { pages: [['2']], reportedTotal: 5 } };
  const equalResult = await exec(
    equal,
    makeFake(equalListings),
    { paths: 'auto', stage: 'discover' },
    { tree },
  );
  assert.equal(equalResult.exitCode, 0);
  assert.equal(equal.stores.meta.get('pathsMode'), 'first');
  assert.equal(equal.stores.discovery.size, 3);
});

test('(h) a second run lock on the same directory is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-lock-'));
  const release = acquireRunLock(dir);
  assert.throws(() => acquireRunLock(dir), /Another crawl is running/);
  release();
});

test('--max-jobs stops job fetching and reports a resumable exit code', async () => {
  const env = await makeEnv();
  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake, { maxJobs: 3, concurrency: 1, stage: 'fetch' });
  // Stage fetch alone has nothing discovered yet.
  assert.equal(result.exitCode, 0);
  const discovered = await exec(env, fake, { stage: 'discover' });
  assert.equal(discovered.exitCode, 0);
  const limited = await exec(env, fake, { maxJobs: 3, concurrency: 1, stage: 'fetch' });
  assert.equal(limited.exitCode, 2);
  assert.equal(limited.counters.jobsFetchedThisRun, 3);
  const done = await exec(env, makeFake(LISTINGS));
  assert.equal(done.exitCode, 0);
});

test('a challenge or access block stops the run with exit code 2 and no attempt is consumed', async () => {
  const env = await makeEnv();
  const fake = makeFake(LISTINGS, (_u, kind) => {
    if (kind === 'job') throw new CrawlFailure('ACCESS_DENIED', 'blocked');
  });
  const result = await exec(env, fake, { concurrency: 1 });
  assert.equal(result.exitCode, 2);
  assert.ok(
    [...env.stores.jobs.values()].every((j) => j.attempts === 0 && j.status === 'DISCOVERED'),
  );
});

test('removed jobs are recorded and never retried', async () => {
  const env = await makeEnv();
  const fake = makeFake(LISTINGS);
  const original = fake.fetcher.fetchHtml;
  fake.fetcher.fetchHtml = async (url, kind) => {
    if (kind === 'job' && url === jobUrl('1001')) {
      fake.calls.push({ url, kind });
      return { status: 200, finalUrl: url, html: '<html><title>Tìm việc làm nhanh</title></html>' };
    }
    return original(url, kind);
  };
  const result = await exec(env, fake);
  assert.equal(result.exitCode, 0);
  assert.equal(env.stores.jobs.get('1001')?.status, 'REMOVED');
  assert.ok(!fs.existsSync(path.join(env.dirs.rawJobs, '1001.json')));
  const again = makeFake(LISTINGS);
  const second = await exec(await reopen(env), again);
  assert.equal(second.exitCode, 0);
  assert.equal(again.calls.length, 0);
});

test('assets: 429 is retried, invalid bodies fail, existing files are re-validated without downloading', async () => {
  const env = await makeEnv();
  let attempts = 0;
  const flaky = async () => {
    attempts += 1;
    if (attempts === 1) return { status: 429, body: Buffer.alloc(0), contentType: null };
    return { status: 200, body: PNG, contentType: 'image/png' };
  };
  const ok = await exec(env, makeFake(LISTINGS), {}, { assets: flaky });
  assert.equal(ok.exitCode, 0);
  assert.equal(attempts, 2);
  const record = env.stores.assets.get('245613:logo')!;
  assert.equal(record.status, 'OK');
  assert.equal(record.mimeType, 'image/png');
  assert.equal(record.sizeBytes, PNG.length);
  assert.match(record.sha256 ?? '', /^[0-9a-f]{64}$/);

  // Invalid body (HTML) never reaches disk; the run reports failures.
  const bad = await makeEnv();
  const html = async () => ({
    status: 200,
    body: Buffer.from('<html></html>'),
    contentType: 'text/html',
  });
  const failed = await exec(bad, makeFake(LISTINGS), {}, { assets: html });
  assert.equal(failed.exitCode, 3);
  assert.equal(bad.stores.assets.get('245613:logo')?.status, 'FAILED');
  assert.ok(
    !fs.existsSync(path.join(bad.dirs.assets, '245613')) ||
      fs.readdirSync(path.join(bad.dirs.assets, '245613')).length === 0,
  );

  // A file on disk without a record is validated and recorded, never downloaded again.
  const existing = await makeEnv();
  const dir = path.join(existing.dirs.assets, '245613');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'logo.png'), PNG);
  let downloads = 0;
  const counting = async () => {
    downloads += 1;
    return { status: 200, body: PNG, contentType: 'image/png' };
  };
  const revalidated = await exec(existing, makeFake(LISTINGS), {}, { assets: counting });
  assert.equal(revalidated.exitCode, 0);
  assert.equal(downloads, 0);
  assert.equal(existing.stores.assets.get('245613:logo')?.status, 'OK');
});

test('(i) detail fetches start before discovery has finished', async () => {
  const env = await makeEnv();
  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake);
  assert.equal(result.exitCode, 0);
  const kinds = fake.calls.map((c) => c.kind);
  const firstDetail = kinds.findIndex((k) => k !== 'listing');
  const lastListing = kinds.lastIndexOf('listing');
  assert.ok(firstDetail > 0 && firstDetail < lastListing, kinds.join(','));
});

test('(j) extraction failures are logged with a replayable HTML snapshot', async () => {
  const env = await makeEnv();
  const fake = makeFake({ '1/10/100': { pages: [['1001']] }, '1/10/101': { pages: [['1101']] } });
  const broken = JOB_HTML.replace(/"title"\s*:/, '"brokenTitle":');
  assert.notEqual(broken, JOB_HTML);
  const inner = fake.fetcher.fetchHtml.bind(fake.fetcher);
  fake.fetcher.fetchHtml = async (url, kind) =>
    kind === 'job'
      ? { status: 200, finalUrl: url, html: broken, via: 'http' as const }
      : inner(url, kind);

  const logs: FailureEntry[] = [];
  const snapshots: Array<{ kind: string; id: string; html: string }> = [];
  const failureLog = {
    record: (entry: FailureEntry) => void logs.push(entry),
    saveSnapshot: (kind: string, id: string, html: string) => {
      snapshots.push({ kind, id, html });
      return `snap-${kind}-${id}.html`;
    },
  };
  const result = await runEngine(
    {
      baseUrl: BASE,
      fetcher: fake.fetcher,
      failureLog,
      assets: { download: async () => ({ status: 200, body: PNG, contentType: 'image/png' }) },
      stores: env.stores,
      tree: makeTree(),
      dirs: env.dirs,
      abort: new AbortHandle(),
      now: () => new Date('2026-11-16T00:00:00.000Z'),
      assetSpacingMs: 0,
      assetThrottleWaitMs: 0,
    },
    { ...DEFAULT_OPTS, l1: [1] },
  );
  assert.equal(result.exitCode, 3);
  const failures = logs.filter((e) => e.event === 'failure' && e.id === '1001');
  assert.deepEqual(
    failures.map((e) => e.attempt),
    [1, 2, 3],
  );
  assert.deepEqual(
    failures.map((e) => e.willRetry),
    [true, true, false],
  );
  assert.equal(failures[0]!.code, 'PARSE_FAILED');
  assert.equal(failures[0]!.via, 'http');
  assert.equal(failures[0]!.url, jobUrl('1001'));
  assert.equal(failures[0]!.snapshot, 'snap-job-1001.html');
  assert.equal(snapshots[0]!.html, broken);
});

test('(k) a priority L1 is discovered first and its jobs are fetched before the rest', async () => {
  const env = await makeEnv();
  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake, { priorityL1: [2], priorityJobs: 3 });
  assert.equal(result.exitCode, 0);

  // The L1 2 target is walked before any L1 1 listing.
  const listings = fake.urls('listing');
  assert.ok(listings[0]!.includes('cr2cb20cl200'), listings[0]);

  // The first priorityJobs job fetches all belong to L1 2 (ids 2001-2004 and the shared 5000).
  const l1Two = new Set(['2001', '2002', '2003', '2004', '5000']);
  const firstJobs = fake
    .urls('job')
    .slice(0, 3)
    .map((u) => u.match(/(\d+)\.html$/)![1]!);
  assert.ok(
    firstJobs.every((id) => l1Two.has(id)),
    firstJobs.join(','),
  );

  // Everything is still fetched once priority is satisfied, and jobs carry their L1 tags.
  for (const id of DISTINCT_IDS) assert.equal(env.stores.jobs.get(id)?.status, 'FETCHED', id);
  assert.deepEqual(env.stores.jobs.get('5000')?.l1?.slice().sort(), [1, 2]);
});

test('(l) done priority targets are re-walked once to tag already-discovered jobs', async () => {
  const env = await makeEnv();
  await exec(env, makeFake(LISTINGS));
  for (const j of env.stores.jobs.values()) {
    const { l1: _drop, ...rest } = j;
    env.stores.jobs.set(j.id, rest);
  }
  const rec = env.stores.discovery.get('2/20/200')!;
  env.stores.discovery.set('2/20/200', { ...rec, tagged: false });

  const fake = makeFake(LISTINGS);
  const result = await exec(env, fake, { priorityL1: [2], priorityJobs: 2 });
  assert.equal(result.exitCode, 0);
  assert.equal(fake.urls('listing').filter((u) => u.includes('cr2cb20cl200')).length, 3);
  assert.deepEqual(env.stores.jobs.get('2001')?.l1, [2]);
  assert.equal(env.stores.jobs.get('1001')?.l1, undefined);
  assert.equal(fake.urls('job').length, 0, 'no job is fetched twice');
});

test('(m) --verbose logs every step; without it no DBG line is written', async () => {
  const run = async (verbose: boolean): Promise<string[]> => {
    const lines: string[] = [];
    setLogSink((text) => void lines.push(text));
    setVerbose(verbose);
    try {
      const env = await makeEnv();
      await exec(
        env,
        makeFake({
          '1/10/100': { pages: [['1001', '1002'], ['1003']] },
          '1/10/101': { pages: [['1101']] },
        }),
        { l1: [1] },
      );
    } finally {
      setVerbose(false);
      setLogSink(null);
    }
    return lines;
  };

  const quiet = (await run(false)).filter((l) => l.includes('DBG'));
  assert.equal(quiet.length, 0);

  const text = (await run(true)).join('');
  for (const expected of [
    'task start: listing 1/10/100:1',
    'discover 1/10/100 page 1/2: 2 jobs on page, 2 new',
    'discover 1/10/100: cursor 2/2 pages, status DONE',
    'job 1001: extracted',
    'job 1001: FETCHED',
    'company 245613: extracted',
    'task done: job 1001',
  ]) {
    assert.ok(text.includes(expected), `missing "${expected}"`);
  }
});
