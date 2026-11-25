/**
 * Cleans a submitted soft-skill list: collapses whitespace, drops blanks and
 * case/diacritic-width duplicates, keeping the first spelling and the order.
 */
export function normalizeSoftSkills(
  values: readonly string[] | null | undefined,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values ?? []) {
    const label = value.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!label) continue;
    const key = label.normalize('NFKC').toLocaleLowerCase('vi');
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}
