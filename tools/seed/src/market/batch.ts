export interface SeedBatchOptions {
  batchSize?: number;
  batchDelayMs?: number;
}

export function resolveSeedBatchOptions(
  options: SeedBatchOptions = {},
  env: NodeJS.ProcessEnv = process.env,
): Required<SeedBatchOptions> {
  const batchSize = options.batchSize ?? Number(env.OPS_SEED_BATCH_SIZE ?? 50);
  const batchDelayMs = options.batchDelayMs ?? Number(env.OPS_SEED_BATCH_DELAY_MS ?? 250);
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
    throw new Error('--batch-size / OPS_SEED_BATCH_SIZE must be a positive safe integer');
  }
  if (!Number.isSafeInteger(batchDelayMs) || batchDelayMs < 0 || batchDelayMs > 2_147_483_647) {
    throw new Error(
      '--batch-delay-ms / OPS_SEED_BATCH_DELAY_MS must be an integer from 0 to 2147483647',
    );
  }
  return { batchSize, batchDelayMs };
}
