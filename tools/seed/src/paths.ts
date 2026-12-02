import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '../../..');
export const MARKET_ROOT = path.join(REPO_ROOT, '.local', 'seed', 'market');

/** Crawl data v2 lives under its own root; the v1 tree is left untouched and unused. */
export const V2_ROOT = path.join(MARKET_ROOT, 'v2');

export const PATHS = {
  siteConfig: path.join(MARKET_ROOT, 'site.json'),
  authDir: path.join(MARKET_ROOT, 'auth'),
  authState: path.join(MARKET_ROOT, 'auth', 'storage-state.json'),
  stateDir: path.join(V2_ROOT, 'state'),
  categories: path.join(V2_ROOT, 'state', 'categories.json'),
  locations: path.join(V2_ROOT, 'state', 'locations.json'),
  rawJobs: path.join(V2_ROOT, 'raw', 'jobs'),
  rawCompanies: path.join(V2_ROOT, 'raw', 'companies'),
  assets: path.join(V2_ROOT, 'assets'),
  normalized: path.join(V2_ROOT, 'normalized'),
  reports: path.join(V2_ROOT, 'reports'),
  logs: path.join(V2_ROOT, 'logs'),
  debug: path.join(MARKET_ROOT, 'debug'),
} as const;

export function ensureMarketDirs(): void {
  for (const dir of [
    PATHS.authDir,
    PATHS.stateDir,
    PATHS.rawJobs,
    PATHS.rawCompanies,
    PATHS.assets,
    PATHS.normalized,
    PATHS.reports,
    PATHS.logs,
    PATHS.debug,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function contentHash(payload: unknown): string {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) out[key] = sortKeys(obj[key]);
    return out;
  }
  return value;
}

/** Strip known secret substrings from log/error text. Never log credentials. */
export function redactSecrets(
  text: string,
  secrets: readonly (string | undefined | null)[],
): string {
  let out = text;
  for (const secret of secrets) {
    if (!secret || secret.length < 2) continue;
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}
