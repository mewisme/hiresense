import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildLocationIndex,
  parseLocationList,
  planLocationRows,
  resolveLocationIds,
  type LocationDbRow,
} from '../src/market/locations.js';

function entry(id: number, parent: number, short: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    parent,
    name: `${short} - X`,
    short_name: short,
    name_with_prefix: short,
    alias: short.toLowerCase().replace(/\s+/g, '-'),
    deprecated: 0,
    new_province_id: null,
    ...extra,
  };
}

function payload() {
  const list = [
    entry(2, 0, 'Hồ Chí Minh', { new_province_id: 2 }),
    entry(3, 0, 'Bình Dương', { deprecated: 1, new_province_id: 2 }),
    entry(10001, 0, 'Đức', { new_province_id: 10001 }),
    entry(20000, 2, 'Phường An Hội Tây'),
    entry(20001, 2, 'Phường Bến Nghé'),
    entry(20002, 2, 'Phường Bến Nghé'),
    entry(301, 3, 'Thủ Dầu Một', { deprecated: 1 }),
    entry(20500, 10001, 'Berlin Mitte'),
  ];
  // The parser rejects tiny payloads, so pad with unrelated wards.
  for (let i = 0; i < 600; i += 1) list.push(entry(30000 + i, 2, `Phường Giả ${i}`));
  return { data: { listLocation: list } };
}

test('parseLocationList validates the payload and keeps the stored fields', () => {
  const nodes = parseLocationList(payload());
  assert.equal(nodes.length, 608);
  assert.deepEqual(nodes[1], {
    id: 3,
    parent: 0,
    name: 'Bình Dương - X',
    shortName: 'Bình Dương',
    nameWithPrefix: 'Bình Dương',
    alias: 'bình-dương',
    deprecated: true,
    newProvinceId: 2,
  });
  assert.throws(() => parseLocationList({ data: { listLocation: [] } }), /too small/);
  const orphan = payload();
  orphan.data.listLocation.push(entry(99999, 12345, 'Mồ côi'));
  assert.throws(() => parseLocationList(orphan), /unknown parent/);
});

test('planLocationRows classifies kinds and country codes', () => {
  const rows = planLocationRows(parseLocationList(payload()));
  const byId = new Map(rows.map((r) => [r.id, r]));
  assert.equal(byId.get(2)?.kind, 'PROVINCE');
  assert.equal(byId.get(20000)?.kind, 'WARD');
  assert.equal(byId.get(301)?.kind, 'DISTRICT');
  assert.equal(byId.get(2)?.countryCode, 'VN');
  assert.equal(byId.get(10001)?.countryCode, null);
  assert.equal(byId.get(20500)?.countryCode, null, 'children inherit the foreign province');
});

test('the location index resolves merged provinces and unambiguous wards only', () => {
  const rows = planLocationRows(parseLocationList(payload()));
  // Use external ids as database ids.
  const dbRows: LocationDbRow[] = rows.map((r) => ({
    id: BigInt(r.id),
    kind: r.kind,
    parentId: r.parent === 0 ? null : BigInt(r.parent),
    mergedIntoId:
      r.kind === 'PROVINCE' && r.newProvinceId != null && r.newProvinceId !== r.id
        ? BigInt(r.newProvinceId)
        : null,
    name: r.shortName,
  }));
  const index = buildLocationIndex(dbRows);

  assert.deepEqual(resolveLocationIds(index, 'Hồ Chí Minh', 'Phường An Hội Tây'), {
    provinceId: 2n,
    wardId: 20000n,
  });
  // A pre-merger province name resolves to the province it was merged into.
  assert.equal(resolveLocationIds(index, 'Bình Dương', null).provinceId, 2n);
  // Accent-insensitive matching.
  assert.equal(resolveLocationIds(index, 'ho chi minh', 'phuong an hoi tay').wardId, 20000n);
  // Two wards with the same name in one province are ambiguous, so no ward is linked.
  assert.equal(resolveLocationIds(index, 'Hồ Chí Minh', 'Phường Bến Nghé').wardId, null);
  assert.equal(resolveLocationIds(index, 'Hồ Chí Minh', 'Phường Bến Nghé').provinceId, 2n);
  // Unknown or missing names link nothing.
  assert.deepEqual(resolveLocationIds(index, 'Atlantis', 'Phường An Hội Tây'), {
    provinceId: null,
    wardId: null,
  });
  assert.deepEqual(resolveLocationIds(index, null, null), { provinceId: null, wardId: null });
});
