export class QueuedWorkloadError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'QueuedWorkloadError';
  }
}
