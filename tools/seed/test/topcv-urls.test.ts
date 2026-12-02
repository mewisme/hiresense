import assert from 'node:assert/strict';
import test from 'node:test';

import {
  categoryListUrl,
  companyIdFromUrl,
  jobIdFromUrl,
  stripQuery,
} from '../src/market/topcv-urls.js';

test('id extraction handles standard and brand URLs', () => {
  assert.equal(jobIdFromUrl('https://www.topcv.vn/viec-lam/abc/123.html?ta_source=x'), '123');
  assert.equal(
    jobIdFromUrl('https://www.topcv.vn/brand/misa/tuyen-dung/some-job-j2350129.html?ta=1'),
    '2350129',
  );
  assert.equal(jobIdFromUrl('https://www.topcv.vn/cong-ty/a/1.html'), null);
  assert.equal(companyIdFromUrl('https://www.topcv.vn/cong-ty/a-b/245613.html'), '245613');
  assert.equal(companyIdFromUrl('https://www.topcv.vn/brand/misa?id=3786'), '3786');
  assert.equal(companyIdFromUrl('https://www.topcv.vn/brand/misa'), null);
  assert.equal(stripQuery('https://x.vn/a.html?b=1#c'), 'https://x.vn/a.html');
});

test('categoryListUrl uses the canonical path once known', () => {
  const t = { l1: 1, l2: 17, l3: 83 };
  assert.equal(
    categoryListUrl('https://www.topcv.vn', t, 1),
    'https://www.topcv.vn/tim-viec-lam-x-cr1cb17cl83',
  );
  assert.equal(
    categoryListUrl('https://www.topcv.vn/', t, 3, '/tim-viec-lam-sales-manager-cr1cb17cl83'),
    'https://www.topcv.vn/tim-viec-lam-sales-manager-cr1cb17cl83?page=3',
  );
});
