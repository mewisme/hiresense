import assert from 'node:assert/strict';
import test from 'node:test';

import { extractListingPage } from '../src/market/discover.js';
import { fixture } from './helpers.js';

test('extractListingPage reads totals, pagination and job cards', () => {
  const page = extractListingPage(fixture('topcv-listing-sales.html'));
  assert.equal(page.reportedTotal, 9292);
  assert.equal(page.currentPage, 1);
  assert.equal(page.totalPages, 186);
  assert.equal(page.jobs.length, 50);
  assert.equal(page.jobs[0]!.externalJobId, '2350369');
  assert.match(page.jobs[0]!.url, /\/viec-lam\/.+\/2350369\.html$/);
  assert.ok(!page.jobs[0]!.url.includes('?'));
  assert.equal(new Set(page.jobs.map((j) => j.externalJobId)).size, 50);
});

test('extractListingPage tolerates pages without cards', () => {
  assert.deepEqual(extractListingPage('<html><title>x</title></html>'), {
    reportedTotal: null,
    currentPage: null,
    totalPages: null,
    jobs: [],
  });
});
