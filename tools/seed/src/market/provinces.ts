import { TOPCV_PROVINCES } from './provinces-data.js';

const FOREIGN_IDS = new Set([100, 10001, 10002]);

export function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const byId = new Map(TOPCV_PROVINCES.map((row) => [row[0], row]));
const byKey = new Map<string, number>();

function addKey(key: string, newId: number): void {
  if (key && !byKey.has(key)) byKey.set(key, newId);
}

for (const [, shortName, withPrefix, newId] of TOPCV_PROVINCES) {
  addKey(fold(shortName), newId);
  addKey(fold(withPrefix), newId);
  addKey(fold(withPrefix.replace(/^(tỉnh|thành phố)\s+/i, '')), newId);
}
for (const alias of ['tp hcm', 'tphcm', 'tp ho chi minh', 'sai gon', 'ho chi minh city', 'hcm']) {
  addKey(alias, 2);
}
for (const alias of ['ha noi city', 'tp ha noi']) addKey(alias, 1);
addKey('ba ria vung tau', 2);
addKey('da nang city', 8);

export interface CanonicalProvince {
  id: number;
  name: string;
  isForeign: boolean;
}

/**
 * Resolve a free-text province (old or new administrative name, with or without
 * a "tỉnh"/"thành phố"/"(mới)" decoration) to the current province TopCV uses.
 */
export function canonicalProvince(text: string | null | undefined): CanonicalProvince | null {
  if (!text) return null;
  const cleaned = fold(
    text.replace(/\(\s*(mới|cũ)\s*\)/gi, ' ').replace(/^(tỉnh|thành phố|tp\.?)\s+/i, ''),
  );
  const newId = byKey.get(cleaned) ?? byKey.get(fold(text));
  if (newId == null) return null;
  const row = byId.get(newId);
  return row ? { id: row[0], name: row[1], isForeign: FOREIGN_IDS.has(row[0]) } : null;
}
