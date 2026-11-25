/**
 * Deterministic contact extraction: emails, phones and links. Port of apps/ai
 * parsers/resume_contacts.py.
 *
 * Values are found by regex in the source text (or read from PDF link
 * annotations); nothing here uses a model. `start`/`end` are UTF-16 indices
 * into `text`; `pages` must be in the same coordinates (convert serialized
 * code point spans with SourceOffsets.toUtf16 first).
 */
import { pyRegExp, pyStrip, rstripChars } from './source-text.util';

export interface PageSpanLike {
  page: number;
  start: number;
  end: number;
}

export interface ContactMatch {
  value: string;
  start: number;
  end: number;
  page: number | null;
  e164: string | null;
}

export type LinkSource = 'TEXT' | 'ANNOTATION' | 'BOTH';

export interface LinkMatch {
  kind: string;
  url: string;
  source: LinkSource;
  start: number | null;
  end: number | null;
  page: number | null;
}

const EMAIL_SOURCE =
  '(?<![A-Za-z0-9._%+\\-])[A-Za-z0-9._%+\\-]+@[A-Za-z0-9\\-]+(?:\\.[A-Za-z0-9\\-]+)*\\.[A-Za-z]{2,}(?![A-Za-z0-9\\-])';
const PHONE_SOURCE =
  '(?<![\\w+])\\(?\\+?\\(?\\d[\\d \\t.\\-()]{7,22}\\d(?![\\w])';
const YEAR_GROUP = pyRegExp('^(?:19|20)\\d{2}$');

const KNOWN_HOSTS = [
  'linkedin\\.com',
  'github\\.com',
  'gitlab\\.com',
  'behance\\.net',
  'dribbble\\.com',
  'stackoverflow\\.com',
  'twitter\\.com',
  'x\\.com',
  'facebook\\.com',
  'fb\\.com',
  'youtube\\.com',
  'youtu\\.be',
  'scholar\\.google\\.[a-z.]+',
  'orcid\\.org',
];
const URL_TAIL = '[^\\s<>"\'\\]\\)]*';
const LINK_SOURCE =
  '(?<![\\w@./\\-])(?:' +
  `https?://${URL_TAIL}` +
  `|www\\.[A-Za-z0-9\\-]+(?:\\.[A-Za-z0-9\\-]+)+(?:/${URL_TAIL})?` +
  `|(?:[a-z0-9\\-]+\\.)?(?:${KNOWN_HOSTS.join('|')})(?![\\w\\-]|\\.\\w)(?:/${URL_TAIL})?` +
  ')';
const TRAILING_PUNCTUATION = '.,;:!?';
const HTTP_PREFIX = pyRegExp('^https?://', 'i');

const HOST_KINDS: ReadonlyArray<readonly [string, string]> = [
  ['linkedin.com', 'LINKEDIN'],
  ['github.com', 'GITHUB'],
  ['gitlab.com', 'GITLAB'],
  ['behance.net', 'BEHANCE'],
  ['dribbble.com', 'DRIBBBLE'],
  ['stackoverflow.com', 'STACKOVERFLOW'],
  ['twitter.com', 'TWITTER'],
  ['x.com', 'TWITTER'],
  ['facebook.com', 'FACEBOOK'],
  ['fb.com', 'FACEBOOK'],
  ['youtube.com', 'YOUTUBE'],
  ['youtu.be', 'YOUTUBE'],
  ['orcid.org', 'ORCID'],
];

/** 1-based page containing the offset, or null. */
export function pageForOffset(
  pages: readonly PageSpanLike[],
  offset: number | null,
): number | null {
  if (offset === null) return null;
  for (const item of pages)
    if (item.start <= offset && offset < item.end) return item.page;
  return null;
}

export function extractEmails(
  text: string,
  pages: readonly PageSpanLike[] = [],
): ContactMatch[] {
  const results: ContactMatch[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(pyRegExp(EMAIL_SOURCE, 'g'))) {
    const value = match[0].toLowerCase();
    if (seen.has(value)) continue;
    seen.add(value);
    results.push({
      value,
      start: match.index,
      end: match.index + match[0].length,
      page: pageForOffset(pages, match.index),
      e164: null,
    });
  }
  return results;
}

export function extractPhones(
  text: string,
  pages: readonly PageSpanLike[] = [],
): ContactMatch[] {
  const results: ContactMatch[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(pyRegExp(PHONE_SOURCE, 'g'))) {
    const raw = match[0];
    let stripped = rstripChars(raw, ' \t.-(');
    stripped = balanceTrailingParenthesis(stripped);
    const start = match.index;
    const end = start + stripped.length;
    const digits = stripped.replace(/\D/gu, '');
    if (digits.length < 9 || digits.length > 15) continue;
    if (looksLikeYearSequence(stripped)) continue;
    if (seen.has(digits)) continue;
    seen.add(digits);
    results.push({
      value: stripped,
      start,
      end,
      page: pageForOffset(pages, start),
      e164: toE164(stripped, digits),
    });
  }
  return results;
}

function count(value: string, char: string): number {
  let total = 0;
  for (const current of value) if (current === char) total += 1;
  return total;
}

// A trailing ")" without an opener belongs to surrounding prose, not the number.
function balanceTrailingParenthesis(input: string): string {
  let value = input;
  while (value.endsWith(')') && count(value, ')') > count(value, '('))
    value = rstripChars(value.slice(0, -1), ' \t.-');
  return value;
}

function looksLikeYearSequence(value: string): boolean {
  const groups = value.split(/[ \t.\-()]+/u).filter((group) => group);
  return groups.length > 0 && groups.every((group) => YEAR_GROUP.test(group));
}

function toE164(raw: string, digits: string): string | null {
  if (raw.replace(/^[( \t]+/u, '').startsWith('+'))
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.startsWith('0') && digits.length === 10)
    return `+84${digits.slice(1)}`;
  return null;
}

export function extractLinks(
  text: string,
  pdfLinks: readonly string[] = [],
  pages: readonly PageSpanLike[] = [],
): LinkMatch[] {
  const found = new Map<string, LinkMatch>();
  const order: string[] = [];
  for (const match of text.matchAll(pyRegExp(LINK_SOURCE, 'gi'))) {
    let raw = rstripChars(match[0], TRAILING_PUNCTUATION);
    raw = balanceTrailingBracket(raw);
    if (!raw) continue;
    const url = HTTP_PREFIX.test(raw) ? raw : `https://${raw}`;
    const key = linkKey(url);
    if (found.has(key)) continue;
    const host = hostOf(url);
    if (!host || !host.includes('.')) continue;
    order.push(key);
    found.set(key, {
      kind: kindForHost(host),
      url,
      source: 'TEXT',
      start: match.index,
      end: match.index + raw.length,
      page: pageForOffset(pages, match.index),
    });
  }

  for (const annotation of pdfLinks) {
    const value = pyStrip(annotation);
    if (!HTTP_PREFIX.test(value)) continue;
    const host = hostOf(value);
    if (!host) continue;
    const key = linkKey(value);
    const existing = found.get(key);
    if (existing !== undefined) {
      found.set(key, {
        kind: existing.kind,
        url: value,
        source:
          existing.source === 'TEXT' || existing.source === 'BOTH'
            ? 'BOTH'
            : 'ANNOTATION',
        start: existing.start,
        end: existing.end,
        page: existing.page,
      });
      continue;
    }
    order.push(key);
    found.set(key, {
      kind: kindForHost(host),
      url: value,
      source: 'ANNOTATION',
      start: null,
      end: null,
      page: null,
    });
  }
  return order.map((key) => found.get(key) as LinkMatch);
}

function balanceTrailingBracket(input: string): string {
  let value = input;
  while (value.endsWith(')') && count(value, ')') > count(value, '('))
    value = rstripChars(value.slice(0, -1), TRAILING_PUNCTUATION);
  return value;
}

/** Hostname like Python `urlsplit(url).hostname` (lowercased, no port). */
function hostOf(input: string): string {
  // eslint-disable-next-line no-control-regex
  const url = input.replace(/[\t\r\n]/gu, '').replace(/^[\x00-\x20]+/u, '');
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/u.exec(url);
  let rest = scheme ? url.slice(scheme[0].length) : url;
  if (!rest.startsWith('//')) return '';
  rest = rest.slice(2);
  const end = rest.search(/[/?#]/u);
  let netloc = end === -1 ? rest : rest.slice(0, end);
  const at = netloc.lastIndexOf('@');
  if (at !== -1) netloc = netloc.slice(at + 1);
  let host: string;
  if (netloc.startsWith('[')) {
    const close = netloc.indexOf(']');
    if (close === -1) return '';
    host = netloc.slice(1, close);
  } else {
    const colon = netloc.indexOf(':');
    host = colon === -1 ? netloc : netloc.slice(0, colon);
  }
  return host.toLowerCase();
}

function linkKey(url: string): string {
  let value = pyStrip(url).replace(HTTP_PREFIX, '').toLowerCase();
  value = value.replace(/^www\./u, '');
  return rstripChars(value, '/');
}

function kindForHost(host: string): string {
  const bare = host.startsWith('www.') ? host.slice(4) : host;
  for (const [domain, kind] of HOST_KINDS)
    if (bare === domain || bare.endsWith(`.${domain}`)) return kind;
  if (bare.startsWith('scholar.google.')) return 'SCHOLAR';
  return 'WEBSITE';
}
