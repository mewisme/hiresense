import { assignSlug } from './slug.js';

export type JobAction = 'create' | 'new-version' | 'unchanged' | 'frozen';

/**
 * Moderation/lifecycle states an operator or admin set on an imported job. The importer never
 * writes versions or pins for them, so a changed source hash cannot revive the job. CLOSED is
 * included because the importer cannot tell its own auto-close from a manual close.
 */
export const FROZEN_JOB_STATUSES: readonly string[] = ['CLOSED', 'PAUSED', 'SUSPENDED', 'ARCHIVED'];

export function isFrozenJob(job: { status: string; deletedAt: Date | null }): boolean {
  return job.deletedAt != null || FROZEN_JOB_STATUSES.includes(job.status);
}

/** Identity and change detection live in the DB: `job_sources.source_hash` + the published pin. */
export function decideJobAction(
  existing: { sourceHash: string; hasPublishedVersion: boolean; frozen?: boolean } | undefined,
  sourceHash: string,
): JobAction {
  if (!existing) return 'create';
  if (existing.frozen) return 'frozen';
  return existing.hasPublishedVersion && existing.sourceHash === sourceHash
    ? 'unchanged'
    : 'new-version';
}

/** Slugs a candidate can end up with; the DB lookup must cover all of them. */
export function slugCandidates(base: string, fallbackPrefix: string, externalId: string): string[] {
  return base ? [base, `${base}-${externalId}`] : [`${fallbackPrefix}-${externalId}`];
}

/** Tracks slugs already stored plus those assigned earlier in the same batch. */
export class SlugAllocator {
  private readonly taken: Set<string>;

  constructor(existing: Iterable<string> = []) {
    this.taken = new Set(existing);
  }

  assign(base: string, fallbackPrefix: string, externalId: string): string {
    const slug = assignSlug(base, fallbackPrefix, externalId, (candidate) =>
      this.taken.has(candidate),
    );
    this.taken.add(slug);
    return slug;
  }
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function isExpired(deadline: string | null, now: Date): boolean {
  if (!deadline) return false;
  const time = Date.parse(deadline);
  return !Number.isNaN(time) && time < now.getTime();
}
