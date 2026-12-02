import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { acquireRunLock, JsonlStore } from '../src/market/state-store.js';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'seed-state-'));
}

test('JsonlStore replays records with last write winning', async () => {
  const file = path.join(tempDir(), 'a.jsonl');
  const store = await JsonlStore.open<{ n: number }>(file);
  store.set('x', { n: 1 });
  store.set('y', { n: 2 });
  store.set('x', { n: 3 });
  assert.equal(store.get('x')?.n, 3, 'map is updated synchronously');
  await store.flush();

  const reopened = await JsonlStore.open<{ n: number }>(file);
  assert.equal(reopened.size, 2);
  assert.equal(reopened.get('x')?.n, 3);
  assert.equal(reopened.has('y'), true);
  assert.deepEqual([...reopened.entries()].map(([k]) => k).sort(), ['x', 'y']);
  assert.deepEqual([...reopened.values()].map((v) => v.n).sort(), [2, 3]);
});

test('JsonlStore ignores a torn trailing line and repairs the file', async () => {
  const file = path.join(tempDir(), 'a.jsonl');
  fs.writeFileSync(file, '{"k":"a","v":1}\n{"k":"b","v":{"id":"par');
  const store = await JsonlStore.open<number | object>(file);
  assert.equal(store.size, 1);
  store.set('c', 3);
  await store.flush();
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.deepEqual(
    lines.map((l) => JSON.parse(l).k),
    ['a', 'c'],
  );
});

test('JsonlStore keeps a complete last record that lost its newline', async () => {
  const file = path.join(tempDir(), 'a.jsonl');
  fs.writeFileSync(file, '{"k":"a","v":1}\n{"k":"b","v":2}');
  const store = await JsonlStore.open<number>(file);
  assert.equal(store.get('b'), 2);
  store.set('c', 3);
  await store.flush();
  const reopened = await JsonlStore.open<number>(file);
  assert.equal(reopened.size, 3);
});

test('JsonlStore compacts when the log is much longer than the live set', async () => {
  const file = path.join(tempDir(), 'a.jsonl');
  const store = await JsonlStore.open<number>(file);
  for (let i = 0; i < 1100; i += 1) store.set('same', i);
  store.set('other', 1);
  await store.flush();
  assert.equal(fs.readFileSync(file, 'utf8').trim().split('\n').length, 1101);
  const reopened = await JsonlStore.open<number>(file);
  assert.equal(reopened.get('same'), 1099);
  assert.equal(
    fs.readFileSync(file, 'utf8').trim().split('\n').length,
    2,
    'rewritten from the map',
  );
  assert.equal(fs.existsSync(`${file}.${process.pid}.tmp`), false);
});

test('acquireRunLock refuses a second live run and replaces a stale lock', () => {
  const dir = tempDir();
  const release = acquireRunLock(dir);
  assert.throws(
    () => acquireRunLock(dir),
    new RegExp(`Another crawl is running \\(pid ${process.pid}\\)`),
  );
  release();
  assert.equal(fs.existsSync(path.join(dir, '.lock')), false);

  // A lock left by a process that no longer exists is taken over.
  const dead = spawnSync(process.execPath, ['-e', '']);
  assert.ok(dead.pid);
  fs.writeFileSync(path.join(dir, '.lock'), String(dead.pid));
  const again = acquireRunLock(dir);
  assert.equal(fs.readFileSync(path.join(dir, '.lock'), 'utf8'), String(process.pid));
  again();
});
