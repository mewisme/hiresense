import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SlugAllocator,
  chunk,
  decideJobAction,
  isExpired,
  slugCandidates,
} from '../src/market/import-plan.js';

test('decideJobAction: create, new-version, unchanged', () => {
  assert.equal(decideJobAction(undefined, 'h1'), 'create');
  assert.equal(decideJobAction({ sourceHash: 'h1', hasPublishedVersion: true }, 'h1'), 'unchanged');
  assert.equal(
    decideJobAction({ sourceHash: 'h1', hasPublishedVersion: true }, 'h2'),
    'new-version',
  );
  // Same hash but nothing published yet (e.g. interrupted earlier import) still needs a version.
  assert.equal(
    decideJobAction({ sourceHash: 'h1', hasPublishedVersion: false }, 'h1'),
    'new-version',
  );
});

test('SlugAllocator assigns once per batch and suffixes collisions with the external id', () => {
  const allocator = new SlugAllocator(['taken']);
  assert.equal(allocator.assign('sales', 'job', '10'), 'sales');
  assert.equal(allocator.assign('sales', 'job', '11'), 'sales-11');
  assert.equal(allocator.assign('taken', 'job', '12'), 'taken-12');
  assert.equal(allocator.assign('', 'job', '13'), 'job-13');
  assert.throws(() => allocator.assign('sales', 'job', '11'), /cannot be resolved/);
});

test('slugCandidates covers every slug assign can return', () => {
  assert.deepEqual(slugCandidates('sales', 'job', '10'), ['sales', 'sales-10']);
  assert.deepEqual(slugCandidates('', 'company', '7'), ['company-7']);
});

test('chunk splits into fixed-size parts', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 3), []);
});

test('isExpired compares deadline with now', () => {
  const now = new Date('2026-11-16T00:00:00Z');
  assert.equal(isExpired('2026-09-26T23:59:59+07:00', now), true);
  assert.equal(isExpired('2027-01-01', now), false);
  assert.equal(isExpired(null, now), false);
  assert.equal(isExpired('not a date', now), false);
});
