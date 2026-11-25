import 'server-only';

export type PublicApiResult<T> =
  { kind: 'ok'; data: T } | { kind: 'notFound' } | { kind: 'unavailable' };

const DEFAULT_API_BASE_URL = 'http://localhost:4000';

function firstNonEmpty(...values: Array<string | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function resolveApiBaseUrl(): string | null {
  const configured =
    firstNonEmpty(process.env.WEB_API_INTERNAL_URL, process.env.NEXT_PUBLIC_API_URL) ??
    DEFAULT_API_BASE_URL;
  try {
    const url = new URL(configured);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return configured.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export async function publicApiServerRequest<T>(
  path: string,
  revalidate = 60,
): Promise<PublicApiResult<T>> {
  const baseUrl = resolveApiBaseUrl();
  if (!baseUrl) return { kind: 'unavailable' };
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      headers: { Accept: 'application/json' },
      next: { revalidate },
    });
    if (response.status === 404) return { kind: 'notFound' };
    if (!response.ok) return { kind: 'unavailable' };
    return { kind: 'ok', data: (await response.json()) as T };
  } catch {
    return { kind: 'unavailable' };
  }
}

export function publicResultData<T>(result: PublicApiResult<T>): T | null {
  return result.kind === 'ok' ? result.data : null;
}

export function publicCanonicalUrl(path: string) {
  return new URL(path, 'https://hiresense.life').toString();
}

export function safeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
