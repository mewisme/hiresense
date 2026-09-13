import 'server-only';

const API_BASE_URL = (
  process.env.API_INTERNAL_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  'http://localhost:4000'
).replace(/\/$/, '');

export async function publicApiServerRequest<T>(path: string, revalidate = 60): Promise<T | null> {
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      headers: { Accept: 'application/json' },
      next: { revalidate },
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Public API request failed with status ${response.status}`);
    return response.json() as Promise<T>;
  } catch {
    return null;
  }
}

export function publicCanonicalUrl(path: string) {
  return new URL(path, 'https://hiresense.life').toString();
}

export function safeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
