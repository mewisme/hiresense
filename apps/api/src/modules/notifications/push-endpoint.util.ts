import { isIP } from 'node:net';

const ALLOWED_PUSH_HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

export function isAllowedPushHost(hostname: string): boolean {
  if (
    isIP(hostname) ||
    hostname.startsWith('[') ||
    hostname.includes('localhost')
  )
    return false;
  const lower = hostname.toLowerCase();
  return (
    ALLOWED_PUSH_HOSTS.has(lower) ||
    lower === 'notify.windows.com' ||
    lower.endsWith('.notify.windows.com')
  );
}

export type PushEndpointCheck =
  | { valid: true; endpoint: string }
  | {
      valid: false;
      reason:
        | 'malformed'
        | 'protocol'
        | 'port'
        | 'credentials'
        | 'host'
        | 'not_canonical';
    };

/**
 * Single destination policy for Web Push: HTTPS, default port, no userinfo or
 * fragment, allow-listed provider host. `endpoint` is the canonical href.
 * With `requireCanonical` the input must already equal its serialized form
 * (what browsers report in `PushSubscription.endpoint`).
 */
export function checkPushEndpoint(
  raw: string,
  options: { requireCanonical?: boolean } = {},
): PushEndpointCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { valid: false, reason: 'malformed' };
  }
  if (url.protocol !== 'https:') return { valid: false, reason: 'protocol' };
  if (url.port && url.port !== '443') return { valid: false, reason: 'port' };
  if (url.username || url.password || url.hash)
    return { valid: false, reason: 'credentials' };
  if (!isAllowedPushHost(url.hostname)) return { valid: false, reason: 'host' };
  if (options.requireCanonical && raw !== url.href)
    return { valid: false, reason: 'not_canonical' };
  return { valid: true, endpoint: url.href };
}
