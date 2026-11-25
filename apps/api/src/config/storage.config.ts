import * as path from 'node:path';

export interface StorageR2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
  endpoint: string;
}

export const storageConfig = () => {
  const rawProvider =
    process.env.BACKEND_STORAGE_PROVIDER?.trim().toLowerCase();
  const allowedProviders = ['seed', 'r2'] as const;
  if (
    !rawProvider ||
    !allowedProviders.includes(rawProvider as (typeof allowedProviders)[number])
  ) {
    throw new Error('BACKEND_STORAGE_PROVIDER must be one of: seed, r2');
  }

  const r2AccountId = process.env.BACKEND_STORAGE_R2_ACCOUNT_ID?.trim();
  const r2AccessKeyId = process.env.BACKEND_STORAGE_R2_ACCESS_KEY_ID?.trim();
  const r2SecretAccessKey =
    process.env.BACKEND_STORAGE_R2_SECRET_ACCESS_KEY?.trim();
  const r2Bucket = process.env.BACKEND_STORAGE_R2_BUCKET?.trim();
  const r2PublicUrl = process.env.BACKEND_STORAGE_R2_PUBLIC_URL?.trim().replace(
    /\/+$/,
    '',
  );

  if (rawProvider === 'r2') {
    const requiredR2EnvVars: Array<[string, string | undefined]> = [
      ['BACKEND_STORAGE_R2_ACCOUNT_ID', r2AccountId],
      ['BACKEND_STORAGE_R2_ACCESS_KEY_ID', r2AccessKeyId],
      ['BACKEND_STORAGE_R2_SECRET_ACCESS_KEY', r2SecretAccessKey],
      ['BACKEND_STORAGE_R2_BUCKET', r2Bucket],
      ['BACKEND_STORAGE_R2_PUBLIC_URL', r2PublicUrl],
    ];

    for (const [name, val] of requiredR2EnvVars) {
      if (!val) {
        throw new Error(`${name} is required when BACKEND_STORAGE_PROVIDER=r2`);
      }
    }
  }

  const r2Config: StorageR2Config | undefined =
    r2AccountId && r2AccessKeyId && r2SecretAccessKey && r2Bucket && r2PublicUrl
      ? {
          accountId: r2AccountId,
          accessKeyId: r2AccessKeyId,
          secretAccessKey: r2SecretAccessKey,
          bucket: r2Bucket,
          publicUrl: r2PublicUrl,
          endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
        }
      : undefined;
  return {
    storage: {
      provider: rawProvider,
      seed: {
        dir:
          process.env.BACKEND_STORAGE_SEED_DIR?.trim() ||
          path.resolve(process.cwd(), '.local/seed-storage'),
      },
      r2: r2Config,
    },
  };
};
