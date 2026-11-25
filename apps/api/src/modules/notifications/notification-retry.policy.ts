/** Attempts are consumed at claim time; the Nth claim is the last one allowed. */
export const NOTIFICATION_MAX_ATTEMPTS = 8;
export const NOTIFICATION_RETRY_BASE_MS = 30_000;
export const NOTIFICATION_RETRY_MAX_MS = 15 * 60_000;

/** Backoff after `attempts` consumed claims: 30s, 60s, 120s ... capped at 15m. */
export function notificationRetryBackoffMs(attempts: number): number {
  return Math.min(
    NOTIFICATION_RETRY_BASE_MS * Math.pow(2, Math.max(attempts - 1, 0)),
    NOTIFICATION_RETRY_MAX_MS,
  );
}
