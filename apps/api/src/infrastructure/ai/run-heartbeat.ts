/** Thrown when this worker no longer owns a run it was processing. */
export class RunClaimLostError extends Error {
  constructor() {
    super('AI run is no longer owned by this worker');
    this.name = 'RunClaimLostError';
  }
}

/**
 * Keeps a claimed run alive. When a heartbeat reports that the claim is gone
 * the run is recoverable by another worker, so every later persist or side
 * effect must stop; `assertOwned` is the checkpoint between steps. A failed
 * heartbeat write is tolerated: final writes are fenced by the claim token.
 */
export class RunHeartbeat {
  private timer?: NodeJS.Timeout;
  private stopped = false;
  private lostClaim = false;
  private readonly controller = new AbortController();

  constructor(
    private readonly intervalMs: number,
    private readonly beat: () => Promise<boolean>,
    private readonly onError: (error: unknown) => void,
  ) {
    this.schedule();
  }

  get lost(): boolean {
    return this.lostClaim;
  }

  /** Aborted as soon as the claim is lost; hand it to in-flight inference. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  assertOwned(): void {
    if (this.lostClaim) throw new RunClaimLostError();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(): void {
    if (this.stopped || this.lostClaim) return;
    this.timer = setTimeout(() => void this.tick(), this.intervalMs);
  }

  private async tick(): Promise<void> {
    try {
      if (!(await this.beat())) {
        this.lostClaim = true;
        this.controller.abort(new RunClaimLostError());
      }
    } catch (error) {
      this.onError(error);
    }
    this.schedule();
  }
}
