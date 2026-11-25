import { describe, expect, it } from '@jest/globals';
import * as path from 'node:path';
import { storageConfig } from './storage.config';

describe('storage config', () => {
  describe('storageConfig provider validation', () => {
    const originalEnv = process.env;

    beforeEach(() => {
      process.env = { ...originalEnv };
    });

    afterAll(() => {
      process.env = originalEnv;
    });

    it('rejects an invalid storage provider', () => {
      process.env.BACKEND_STORAGE_PROVIDER = 'unsupported';
      expect(() => storageConfig()).toThrow(
        'BACKEND_STORAGE_PROVIDER must be one of: seed, r2',
      );
    });

    it('throws when BACKEND_STORAGE_PROVIDER is unset', () => {
      delete process.env.BACKEND_STORAGE_PROVIDER;
      expect(() => storageConfig()).toThrow(
        'BACKEND_STORAGE_PROVIDER must be one of: seed, r2',
      );
    });

    it('defaults the seed storage dir and honours BACKEND_STORAGE_SEED_DIR', () => {
      process.env.BACKEND_STORAGE_PROVIDER = 'seed';
      delete process.env.BACKEND_STORAGE_SEED_DIR;
      expect(storageConfig().storage.seed.dir).toBe(
        path.resolve(process.cwd(), '.local/seed-storage'),
      );
      process.env.BACKEND_STORAGE_SEED_DIR = path.resolve('tmp-seed-dir');
      expect(storageConfig().storage.seed.dir).toBe(
        path.resolve('tmp-seed-dir'),
      );
    });

    it('fails startup naming missing env var when BACKEND_STORAGE_PROVIDER=r2', () => {
      process.env.BACKEND_STORAGE_PROVIDER = 'r2';
      delete process.env.BACKEND_STORAGE_R2_ACCOUNT_ID;
      expect(() => storageConfig()).toThrow(
        'BACKEND_STORAGE_R2_ACCOUNT_ID is required when BACKEND_STORAGE_PROVIDER=r2',
      );
    });

    it('succeeds with single R2 bucket config', () => {
      process.env.BACKEND_STORAGE_PROVIDER = 'r2';
      process.env.BACKEND_STORAGE_R2_ACCOUNT_ID = 'acc123';
      process.env.BACKEND_STORAGE_R2_ACCESS_KEY_ID = 'key123';
      process.env.BACKEND_STORAGE_R2_SECRET_ACCESS_KEY = 'secret123';
      process.env.BACKEND_STORAGE_R2_BUCKET = 'hiresense-storage';
      process.env.BACKEND_STORAGE_R2_PUBLIC_URL = 'https://cdn.example.com/';

      const result = storageConfig();
      expect(result.storage.provider).toBe('r2');
      expect(result.storage.r2).toEqual({
        accountId: 'acc123',
        accessKeyId: 'key123',
        secretAccessKey: 'secret123',
        bucket: 'hiresense-storage',
        publicUrl: 'https://cdn.example.com',
        endpoint: 'https://acc123.r2.cloudflarestorage.com',
      });
    });
  });
});
