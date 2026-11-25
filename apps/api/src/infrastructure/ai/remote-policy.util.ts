/** After a failure the remote API is skipped for `cooldownMs` (per capability). */
export class ApiCooldown {
  private until = 0;

  constructor(
    private readonly cooldownMs: number,
    private readonly now: () => number = () => performance.now(),
  ) {}

  available(): boolean {
    return this.now() >= this.until;
  }

  failed(): void {
    this.until = this.now() + this.cooldownMs;
  }

  succeeded(): void {
    this.until = 0;
  }
}

/**
 * Up to `maxActive` concurrent holders plus up to `maxWaiters` FIFO waiters.
 * A caller beyond that is rejected immediately (`onBusy`), a waiter that
 * exceeds its budget is rejected too, so no unbounded in-process queue exists.
 */
export class ConcurrencyLimiter {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(
    private readonly maxActive: number,
    private readonly maxWaiters: number = maxActive,
  ) {}

  async acquire(waitMs: number, onBusy: () => Error): Promise<() => void> {
    if (this.active < this.maxActive) {
      this.active += 1;
      return this.releaser();
    }
    if (this.waiters.length >= this.maxWaiters || waitMs <= 0) throw onBusy();
    return new Promise<() => void>((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        resolve(this.releaser());
      };
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(grant);
        if (index !== -1) this.waiters.splice(index, 1);
        reject(onBusy());
      }, waitMs);
      this.waiters.push(grant);
    });
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      // The slot stays taken when handed straight to the oldest waiter.
      if (next) next();
      else this.active -= 1;
    };
  }
}
