export interface GovernorClock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface GovernorOptions {
  initialRate: number;
  minRate: number;
  maxRate: number;
  baseCooldownMs: number;
  maxCooldownMs: number;
  clock?: GovernorClock;
}

const realClock: GovernorClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve) => {
      if (ms <= 0 || signal?.aborted) {
        resolve();
        return;
      }
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      }
      signal?.addEventListener('abort', done, { once: true });
    }),
};

/**
 * Shared request pacing for every tab: one global rate (requests/second) that
 * behaves like AIMD with a learned ceiling.
 *
 * - A throttle response pauses all traffic (hard cooldown): continuing to hit the
 *   site while throttled kept returning 429.
 * - Responses that arrive during an active cooldown belong to requests that were
 *   already in flight when it began; they are absorbed (no escalation, no rate cut).
 * - A fresh throttle records the rate it happened at as the site limit: the ceiling
 *   becomes 85% of it and the rate restarts just under that, instead of collapsing
 *   to the floor and needing minutes to climb back.
 * - Sustained success raises the rate by 5% per 30 requests up to the ceiling, and
 *   the ceiling itself creeps up 3% per 300 clean requests (towards maxRate) so a
 *   limit that was only temporary is rediscovered.
 */
export class RequestGovernor {
  private readonly clock: GovernorClock;
  private currentRate: number;
  private ceiling: number;
  private nextSlot = 0;
  private cooldownUntil = 0;
  private consecutiveThrottles = 0;
  private sinceThrottle = 0;

  constructor(private readonly opts: GovernorOptions) {
    this.clock = opts.clock ?? realClock;
    this.ceiling = opts.maxRate;
    this.currentRate = Math.min(opts.maxRate, Math.max(opts.minRate, opts.initialRate));
  }

  get rate(): number {
    return this.currentRate;
  }

  get rateCeiling(): number {
    return this.ceiling;
  }

  /** How long a request acquired now would wait for its slot (cooldown included). */
  waitEstimateMs(): number {
    return Math.max(0, Math.max(this.cooldownUntil, this.nextSlot) - this.clock.now());
  }

  get cooldownRemainingMs(): number {
    return Math.max(0, this.cooldownUntil - this.clock.now());
  }

  async acquire(signal?: AbortSignal): Promise<void> {
    while (this.clock.now() < this.cooldownUntil) {
      if (signal?.aborted) return;
      await this.clock.sleep(this.cooldownUntil - this.clock.now(), signal);
    }
    const now = this.clock.now();
    const at = Math.max(now, this.nextSlot);
    this.nextSlot = at + 1000 / this.currentRate;
    if (at > now) await this.clock.sleep(at - now, signal);
  }

  recordSuccess(): void {
    this.sinceThrottle += 1;
    if (this.sinceThrottle >= 10) this.consecutiveThrottles = 0;
    if (this.sinceThrottle % 30 === 0) {
      this.currentRate = Math.min(this.ceiling, this.currentRate * 1.05);
    }
    if (this.sinceThrottle % 300 === 0) {
      this.ceiling = Math.min(this.opts.maxRate, this.ceiling * 1.03);
    }
  }

  /** Returns the cooldown (ms) now in effect. */
  recordThrottle(): number {
    const now = this.clock.now();
    if (now < this.cooldownUntil) return this.cooldownUntil - now;

    const cooldown = Math.min(
      this.opts.maxCooldownMs,
      this.opts.baseCooldownMs * 2 ** this.consecutiveThrottles,
    );
    this.consecutiveThrottles += 1;
    this.sinceThrottle = 0;
    this.ceiling = Math.max(this.opts.minRate, this.currentRate * 0.85);
    this.currentRate = Math.max(this.opts.minRate, this.ceiling * 0.9);
    this.cooldownUntil = now + cooldown;
    this.nextSlot = Math.max(this.nextSlot, this.cooldownUntil);
    return cooldown;
  }
}
