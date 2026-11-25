/**
 * Allowlist helper for user-supplied external URLs (company websites, etc).
 * Returns the normalized href for http/https only, otherwise undefined —
 * never renders `javascript:`, `data:`, or protocol-relative URLs.
 */
export function sanitizeExternalUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

/**
 * Validate an in-app redirect target (e.g. `returnTo` query param).
 * Only same-origin paths starting with a single `/` are allowed.
 */
export function isSafeRelativePath(value: string | null | undefined): value is string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return false;
  }
  try {
    const parsed = new URL(value, 'http://localhost');
    return parsed.origin === 'http://localhost';
  } catch {
    return false;
  }
}

export function safeReturnPath(value: string | null | undefined, fallback = '/'): string {
  return isSafeRelativePath(value) ? value : fallback;
}
