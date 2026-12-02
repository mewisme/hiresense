import assert from 'node:assert/strict';
import test from 'node:test';

import { AbortHandle } from '../src/market/abort.js';
import {
  fetchHtml,
  ThrottledError,
  type FetchDeps,
  type FetchLane,
} from '../src/market/fetcher.js';
import { RequestGovernor } from '../src/market/governor.js';
import type { HttpClient } from '../src/market/http-client.js';

function fakeClock() {
  let t = 1_000_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      if (ms > 0) t += ms;
    },
  };
}

function lane(
  name: string,
  clock: ReturnType<typeof fakeClock>,
  status: number,
  seen: string[],
): FetchLane {
  const http: HttpClient = {
    async get(url) {
      seen.push(`${name} ${url}`);
      return {
        status: () => status,
        text: async () => '<div class="job-item-search-result"></div>',
        url: () => url,
      };
    },
  };
  return {
    name,
    http,
    governor: new RequestGovernor({
      initialRate: 0.35,
      minRate: 0.1,
      maxRate: 0.5,
      baseCooldownMs: 15_000,
      maxCooldownMs: 300_000,
      clock,
    }),
  };
}

function deps(lanes: FetchLane[]): FetchDeps {
  return {
    pool: undefined as never,
    governor: lanes[0]!.governor,
    config: undefined as never,
    abort: new AbortHandle(),
    challengeTimeoutMs: 1000,
    lanes,
    stats: { http: 0, browser: 0 },
  };
}

test('requests are spread over the lanes that can start soonest', async () => {
  const clock = fakeClock();
  const seen: string[] = [];
  const d = deps([lane('v4', clock, 200, seen), lane('v6', clock, 200, seen)]);
  for (let i = 0; i < 6; i += 1) await fetchHtml(d, `https://x.test/${i}`, 'listing');
  assert.deepEqual(d.stats?.lanes, { v4: 3, v6: 3 });
  assert.equal(d.stats?.http, 6);
});

test('a throttled lane cools down on its own while the other lane keeps going', async () => {
  const clock = fakeClock();
  const seen: string[] = [];
  const v4 = lane('v4', clock, 429, seen);
  const v6 = lane('v6', clock, 200, seen);
  const d = deps([v4, v6]);

  // The first pick can be either lane; keep fetching until v4 reports its 429.
  let throttled = 0;
  for (let i = 0; i < 4; i += 1) {
    try {
      await fetchHtml(d, `https://x.test/${i}`, 'listing');
    } catch (err) {
      assert.ok(err instanceof ThrottledError);
      throttled += 1;
    }
  }
  assert.equal(throttled, 1, 'v4 is only tried once while it is cooling down');
  assert.ok(v4.governor.cooldownRemainingMs > 0);
  assert.equal(v6.governor.cooldownRemainingMs, 0);
  assert.ok((d.stats?.lanes?.v6 ?? 0) >= 3);
  assert.equal(seen.filter((s) => s.startsWith('v4')).length, 1);
});
