import assert from 'node:assert/strict';
import test from 'node:test';

import { assignSlug, slugifyName } from '../src/market/slug.js';

test('slugifyName strips diacritics and maps đ', () => {
  assert.equal(slugifyName('Trưởng Nhóm Bán Hàng Trực Tiếp', 80), 'truong-nhom-ban-hang-truc-tiep');
  assert.equal(slugifyName('Đặng Đình Đạt', 80), 'dang-dinh-dat');
  assert.equal(slugifyName('  --Công ty (TNHH) &  Con--  ', 100), 'cong-ty-tnhh-con');
});

test('slugifyName rewrites programming names', () => {
  assert.equal(slugifyName('Senior C++ Developer', 80), 'senior-cpp-developer');
  assert.equal(slugifyName('C# Engineer', 80), 'csharp-engineer');
  assert.equal(slugifyName('ASP.NET Core', 80), 'aspdotnet-core');
});

test('slugifyName cuts at a word boundary within the length limit', () => {
  const title = 'word '.repeat(30).trim();
  const slug = slugifyName(title, 80);
  assert.ok(slug.length <= 80);
  assert.equal(slug, Array(16).fill('word').join('-'));
  assert.ok(!slug.endsWith('-'));
  // A single overlong word is hard-cut.
  assert.equal(slugifyName('a'.repeat(200), 80), 'a'.repeat(80));
});

test('assignSlug falls back for empty bases and suffixes collisions', () => {
  assert.equal(
    assignSlug('', 'job', '123', () => false),
    'job-123',
  );
  assert.equal(
    assignSlug('company-x', 'company', '9', () => false),
    'company-x',
  );
  assert.equal(
    assignSlug('company-x', 'company', '9', (s) => s === 'company-x'),
    'company-x-9',
  );
  assert.throws(() => assignSlug('company-x', 'company', '9', () => true), /Slug collision/);
});
