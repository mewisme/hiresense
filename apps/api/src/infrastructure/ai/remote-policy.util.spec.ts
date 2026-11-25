import { describe, expect, it } from '@jest/globals';
import { ApiCooldown, ConcurrencyLimiter } from './remote-policy.util';

describe('ApiCooldown', () => {
  it('skips the API for the cooldown window and resets on success', () => {
    let now = 0;
    const cooldown = new ApiCooldown(1000, () => now);
    expect(cooldown.available()).toBe(true);
    cooldown.failed();
    expect(cooldown.available()).toBe(false);
    now = 999;
    expect(cooldown.available()).toBe(false);
    now = 1000;
    expect(cooldown.available()).toBe(true);
    cooldown.failed();
    cooldown.succeeded();
    expect(cooldown.available()).toBe(true);
  });
});

describe('ConcurrencyLimiter', () => {
  const busy = () => new Error('busy');

  it('allows one holder and one waiter, rejects the third, hands the slot over in order', async () => {
    const limiter = new ConcurrencyLimiter(1, 1);
    const releaseFirst = await limiter.acquire(1000, busy);
    const order: string[] = [];
    const waiting = limiter.acquire(1000, busy).then((release) => {
      order.push('second');
      return release;
    });
    await expect(limiter.acquire(1000, busy)).rejects.toThrow('busy');
    order.push('first-release');
    releaseFirst();
    releaseFirst(); // idempotent
    const releaseSecond = await waiting;
    expect(order).toEqual(['first-release', 'second']);
    // still held by the second: another caller waits, not an immediate win
    const third = limiter.acquire(1000, busy);
    releaseSecond();
    (await third)();
    // fully free again
    (await limiter.acquire(0, busy))();
  });

  it('rejects a waiter that exceeds its budget and frees the waiter slot', async () => {
    const limiter = new ConcurrencyLimiter(1, 1);
    const release = await limiter.acquire(1000, busy);
    await expect(limiter.acquire(20, busy)).rejects.toThrow('busy');
    const next = limiter.acquire(1000, busy);
    release();
    (await next)();
  });

  it('does not queue when there is no waiting budget', async () => {
    const limiter = new ConcurrencyLimiter(1, 1);
    const release = await limiter.acquire(1000, busy);
    await expect(limiter.acquire(0, busy)).rejects.toThrow('busy');
    release();
  });

  it('runs up to maxActive holders at once and queues the rest FIFO', async () => {
    const limiter = new ConcurrencyLimiter(3, 2);
    const releases = await Promise.all([
      limiter.acquire(1000, busy),
      limiter.acquire(1000, busy),
      limiter.acquire(1000, busy),
    ]);
    const order: string[] = [];
    const fourth = limiter.acquire(1000, busy).then((release) => {
      order.push('fourth');
      return release;
    });
    const fifth = limiter.acquire(1000, busy).then((release) => {
      order.push('fifth');
      return release;
    });
    await expect(limiter.acquire(1000, busy)).rejects.toThrow('busy');
    releases[0]();
    releases[1]();
    const [releaseFourth, releaseFifth] = await Promise.all([fourth, fifth]);
    expect(order).toEqual(['fourth', 'fifth']);
    releaseFourth();
    releaseFifth();
    releases[2]();
    // all three slots are free again
    const again = await Promise.all([
      limiter.acquire(0, busy),
      limiter.acquire(0, busy),
      limiter.acquire(0, busy),
    ]);
    again.forEach((release) => release());
  });
});
