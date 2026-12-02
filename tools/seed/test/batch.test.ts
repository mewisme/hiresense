import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSeedBatchOptions } from '../src/market/batch.js';

// Invalid controls must be rejected before a caller can start any database writes.
test('environment batch controls allow an explicit zero pause', () => {
  assert.deepEqual(
    resolveSeedBatchOptions({}, { OPS_SEED_BATCH_SIZE: '7', OPS_SEED_BATCH_DELAY_MS: '0' }),
    { batchSize: 7, batchDelayMs: 0 },
  );
});

test('explicit batch controls take precedence over environment controls', () => {
  assert.deepEqual(
    resolveSeedBatchOptions(
      { batchSize: 3, batchDelayMs: 10 },
      { OPS_SEED_BATCH_SIZE: 'invalid', OPS_SEED_BATCH_DELAY_MS: 'invalid' },
    ),
    { batchSize: 3, batchDelayMs: 10 },
  );
});

test('batch size cannot produce non-advancing or fractional batch boundaries', () => {
  for (const batchSize of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => resolveSeedBatchOptions({ batchSize }, {}), /batch-size/);
  }
  assert.throws(
    () => resolveSeedBatchOptions({}, { OPS_SEED_BATCH_SIZE: 'invalid' }),
    /batch-size/,
  );
});

test('batch delay rejects invalid or overflowing Node timers', () => {
  for (const batchDelayMs of [-1, 0.5, NaN, Infinity, 2_147_483_648]) {
    assert.throws(() => resolveSeedBatchOptions({ batchDelayMs }, {}), /batch-delay-ms/);
  }
  assert.throws(
    () => resolveSeedBatchOptions({}, { OPS_SEED_BATCH_DELAY_MS: 'invalid' }),
    /batch-delay-ms/,
  );
});
