import type { BrowserContext, Page } from 'playwright-core';

export interface PooledTab {
  page: Page;
  release(opts?: { recycle?: boolean }): Promise<void>;
}

interface Slot {
  page: Page;
  navigations: number;
}

/** FIFO semaphore of `size` browser tabs, created lazily and recycled periodically. */
export class TabPool {
  private active = 0;
  private readonly idle: Slot[] = [];
  private readonly waiters: Array<(slot: Slot | null) => void> = [];
  private closed = false;

  constructor(
    private readonly context: BrowserContext,
    private readonly size: number,
    private readonly recycleAfter = 200,
  ) {
    if (!Number.isInteger(size) || size < 1) throw new Error('TabPool size must be >= 1');
  }

  get capacity(): number {
    return this.size;
  }

  async acquire(): Promise<PooledTab> {
    if (this.closed) throw new Error('TabPool is closed');
    let slot: Slot | null;
    if (this.active < this.size) {
      this.active += 1;
      slot = this.idle.pop() ?? null;
    } else {
      slot = await new Promise<Slot | null>((resolve) => this.waiters.push(resolve));
    }
    if (!slot) {
      try {
        slot = { page: await this.context.newPage(), navigations: 0 };
      } catch (err) {
        this.handOff(null);
        throw err;
      }
    }
    slot.navigations += 1;
    const held = slot;
    let released = false;
    return {
      page: held.page,
      release: async (opts) => {
        if (released) return;
        released = true;
        const recycle = opts?.recycle === true || held.navigations >= this.recycleAfter;
        if (recycle || this.closed) {
          await held.page.close().catch(() => undefined);
          this.handOff(null);
        } else {
          this.handOff(held);
        }
      },
    };
  }

  /** Give the freed capacity (and tab, if any) to the next waiter, or park it. */
  private handOff(slot: Slot | null): void {
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter(slot);
      return;
    }
    this.active -= 1;
    if (slot) this.idle.push(slot);
  }

  async close(): Promise<void> {
    this.closed = true;
    const pages = this.idle.splice(0).map((s) => s.page);
    await Promise.all(pages.map((p) => p.close().catch(() => undefined)));
  }
}
