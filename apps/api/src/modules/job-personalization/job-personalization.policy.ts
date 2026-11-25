import type { JobPersonalizationReason } from '@hiresense/types';
import { normalizeMatchText } from '../skills/skill-dictionary-matcher';

/** Internal only; never returned to candidates. */
export const JOB_PERSONALIZATION_POLICY_VERSION = 'job-discovery-v1';

export const SIGNAL_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
export const SIGNAL_RETENTION_MS = SIGNAL_RETENTION_DAYS * DAY_MS;

export const SIGNAL_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
export const SIGNAL_SWEEP_BATCH = 1000;

/** Content (profile/CV) max 85, behavior max 15. */
export const SCORE_WEIGHTS = {
  skills: 50,
  role: 20,
  location: 10,
  experience: 5,
  search: 5,
  saved: 4,
  applied: 6,
} as const;

export const MAX_CATEGORIES_PER_SEARCH = 3;
export const MIN_CATEGORY_SHARE = 0.25;
export const MIN_ROLE_PHRASE_LENGTH = 3;
export const MAX_REASONS = 2;

export type BehaviorKind = 'SEARCH' | 'SAVED' | 'APPLIED';

function utcDay(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

/** Linear decay over the retention window by whole UTC days. */
export function behaviorDecay(eventAt: Date, now: Date): number {
  const ageDays = Math.min(
    SIGNAL_RETENTION_DAYS,
    Math.max(0, utcDay(now) - utcDay(eventAt)),
  );
  return Math.max(0, 1 - ageDays / SIGNAL_RETENTION_DAYS);
}

export function activityWindowStart(now: Date, resetAt: Date | null): Date {
  const floor = new Date(now.getTime() - SIGNAL_RETENTION_MS);
  return resetAt && resetAt > floor ? resetAt : floor;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Distinct normalized role phrases (>= 3 chars) from free text. */
export function normalizeRolePhrases(
  values: ReadonlyArray<string | null | undefined>,
): string[] {
  const phrases = new Set<string>();
  for (const value of values) {
    if (!value) continue;
    const phrase = normalizeMatchText(value);
    if ([...phrase].length >= MIN_ROLE_PHRASE_LENGTH) phrases.add(phrase);
  }
  return [...phrases].sort();
}

/** POSIX regex matching the whole phrase on Unicode letter/digit boundaries. */
export function buildRolePattern(phrase: string): string {
  return `(^|[^[:alnum:]_])${escapeRegex(phrase)}($|[^[:alnum:]_])`;
}

export function normalizePlace(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const normalized = normalizeMatchText(value);
  return normalized.length > 0 ? normalized : null;
}

export interface ScoreComponents {
  matchedSkillCount: number;
  skills: number;
  role: boolean;
  location: boolean;
  experience: boolean;
  search: number;
  saved: number;
  applied: number;
}

/** At most two reasons, by fixed priority; only for components > 0. */
export function selectReasons(c: ScoreComponents): JobPersonalizationReason[] {
  const reasons: JobPersonalizationReason[] = [];
  if (c.matchedSkillCount > 0)
    reasons.push({ code: 'SKILLS', matchedSkillCount: c.matchedSkillCount });
  if (c.role) reasons.push({ code: 'ROLE' });
  if (c.search > 0) reasons.push({ code: 'SEARCH_INTEREST' });
  if (c.applied > 0) reasons.push({ code: 'APPLIED_INTEREST' });
  if (c.saved > 0) reasons.push({ code: 'SAVED_INTEREST' });
  if (c.location) reasons.push({ code: 'LOCATION' });
  if (c.experience) reasons.push({ code: 'EXPERIENCE' });
  return reasons.slice(0, MAX_REASONS);
}
