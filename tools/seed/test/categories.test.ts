import assert from 'node:assert/strict';
import test from 'node:test';

import { parseCategoryTree } from '../src/market/categories.js';
import { fixture } from './helpers.js';

const tree = parseCategoryTree(JSON.parse(fixture('topcv-categories.json')));

test('parseCategoryTree loads the fixture tree', () => {
  assert.equal(tree.nodes.size, 1044);
  assert.equal(tree.targets('first').length, 869);
  assert.equal(tree.targets('all').length, 1201);
  assert.equal(tree.targets('first').find((t) => t.l3 === 83)?.key, '1/17/83');
  assert.equal(new Set(tree.targets('all').map((t) => t.key)).size, 1201);
});

test('parseCategoryTree rejects malformed trees', () => {
  assert.throws(() => parseCategoryTree({}), /SELECTOR_DRIFT/);
  assert.throws(() => parseCategoryTree({ data: { list_categories: [] } }), /SELECTOR_DRIFT/);
  const raw = JSON.parse(fixture('topcv-categories.json')) as {
    data: { list_categories: Array<{ level: number }> };
  };
  raw.data.list_categories[0]!.level = 2;
  assert.throws(() => parseCategoryTree(raw), /SELECTOR_DRIFT/);
});
