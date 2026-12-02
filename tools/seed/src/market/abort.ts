/** Cooperative cancellation shared by the signal handlers, fetcher and engine. */
export class AbortHandle {
  private readonly controller = new AbortController();

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get aborted(): boolean {
    return this.controller.signal.aborted;
  }

  abort(): void {
    this.controller.abort();
  }
}
