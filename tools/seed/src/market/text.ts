/** Display form of a taxonomy label: NFKC, trimmed, single spaces. */
export function displayText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/**
 * Dedup/lookup key for skills, industries and benefit tags. Same body as
 * `normalizeSkillName` in apps/api/prisma/seed.ts (NFKC, trim, lowercase, collapse spaces).
 */
export function normalizedKey(value: string): string {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ');
}
