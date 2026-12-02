import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { writeBufferIfAbsent, writeJsonIfAbsent } from '../src/market/storage.js';

test('writeJsonIfAbsent never replaces an existing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-write-'));
  const file = path.join(dir, 'nested', 'a.json');
  assert.equal(writeJsonIfAbsent(file, { first: true }), true);
  assert.equal(writeJsonIfAbsent(file, { second: true }), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { first: true });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['a.json'], 'no .tmp left behind');
});

test('writeBufferIfAbsent keeps the original bytes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-write-'));
  const file = path.join(dir, 'logo.png');
  assert.equal(writeBufferIfAbsent(file, Buffer.from([1, 2, 3])), true);
  assert.equal(writeBufferIfAbsent(file, Buffer.from([9, 9])), false);
  assert.deepEqual([...fs.readFileSync(file)], [1, 2, 3]);
  assert.deepEqual(fs.readdirSync(dir), ['logo.png']);
});
