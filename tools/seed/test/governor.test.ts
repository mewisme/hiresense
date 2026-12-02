import assert from 'node:assert/strict';
import test from 'node:test';

import { RequestGovernor } from '../src/market/governor.js';

function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    clock: {
      now: () => t,
      sleep: async (ms: number) => {
        if (ms > 0) t += ms;
      },
    },
    get now() {
      return t;
    },
  };
}

function make(overrides: Partial<ConstructorParameters<typeof RequestGovernor>[0]> = {}) {
  const fc = fakeClock();
  const governor = new RequestGovernor({
    initialRate: 0.3,
    minRate: 0.1,
    maxRate: 0.5,
    baseCooldownMs: 15_000,
    maxCooldownMs: 300_000,
    clock: fc.clock,
    ...overrides,
  });
  return { fc, governor };
}

// Moves the fake clock past the current cooldown so the next throttle counts as a new incident.
function afterCooldown(fc: ReturnType<typeof fakeClock>, governor: RequestGovernor) {
  fc.clock.sleep(governor.cooldownRemainingMs + 1);
}

test('cooldown doubles per consecutive fresh throttle and is capped', () => {
  const { fc, governor } = make();
  const cooldowns: number[] = [];
  for (let i = 0; i < 7; i += 1) {
    cooldowns.push(governor.recordThrottle());
    afterCooldown(fc, governor);
  }
  assert.deepEqual(cooldowns, [15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
});

test('throttles during an active cooldown are absorbed', () => {
  const { governor } = make({ initialRate: 0.4 });
  assert.equal(governor.recordThrottle(), 15_000);
  const rate = governor.rate;
  assert.ok(governor.recordThrottle() <= 15_000);
  assert.ok(governor.recordThrottle() <= 15_000);
  assert.equal(governor.rate, rate);
});

test('ten successes reset the escalation', () => {
  const { fc, governor } = make();
  assert.equal(governor.recordThrottle(), 15_000);
  afterCooldown(fc, governor);
  assert.equal(governor.recordThrottle(), 30_000);
  afterCooldown(fc, governor);
  for (let i = 0; i < 10; i += 1) governor.recordSuccess();
  assert.equal(governor.recordThrottle(), 15_000);
});

test('a throttle learns the ceiling instead of collapsing the rate', () => {
  const { fc, governor } = make({ initialRate: 0.44 });
  governor.recordThrottle();
  assert.ok(Math.abs(governor.rateCeiling - 0.374) < 1e-9);
  assert.ok(Math.abs(governor.rate - 0.3366) < 1e-9);
  afterCooldown(fc, governor);

  // Grows 5% per 30 successes but never beyond the learned ceiling.
  for (let i = 0; i < 29; i += 1) governor.recordSuccess();
  assert.ok(Math.abs(governor.rate - 0.3366) < 1e-9, 'no growth before 30 successes');
  governor.recordSuccess();
  assert.ok(Math.abs(governor.rate - 0.3366 * 1.05) < 1e-9);
  for (let i = 0; i < 270; i += 1) governor.recordSuccess();
  assert.ok(governor.rate <= governor.rateCeiling + 1e-9);

  // The ceiling creeps up after 300 clean requests, never above maxRate.
  assert.ok(governor.rateCeiling > 0.374);
  const clamped = make({ initialRate: 0.5 });
  for (let i = 0; i < 3000; i += 1) clamped.governor.recordSuccess();
  assert.equal(clamped.governor.rate, 0.5);
  assert.equal(clamped.governor.rateCeiling, 0.5);
});

test('rate never drops below minRate', () => {
  const { fc, governor } = make({ initialRate: 0.12 });
  for (let i = 0; i < 5; i += 1) {
    governor.recordThrottle();
    afterCooldown(fc, governor);
  }
  assert.equal(governor.rate, 0.1);
});

test('acquire spaces requests by 1000/rate', async () => {
  const { fc, governor } = make({ initialRate: 0.5 });
  const start = fc.now;
  const times: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    await governor.acquire();
    times.push(fc.now - start);
  }
  assert.deepEqual(times, [0, 2000, 4000, 6000]);
});

test('acquire never resolves before the cooldown ends', async () => {
  const { fc, governor } = make();
  await governor.acquire();
  const throttledAt = fc.now;
  governor.recordThrottle();
  await governor.acquire();
  assert.ok(fc.now >= throttledAt + 15_000);
  // The next slot is also pushed past the cooldown, spaced at the reduced rate.
  const first = fc.now;
  await governor.acquire();
  assert.ok(fc.now - first >= 1000 / governor.rate - 1);
});

test('a throttle never shortens a running cooldown', async () => {
  const { fc, governor } = make();
  const t0 = fc.now;
  governor.recordThrottle();
  governor.recordThrottle();
  await governor.acquire();
  assert.ok(fc.now >= t0 + 15_000);
});
