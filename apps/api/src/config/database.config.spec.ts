import { describe, expect, it } from '@jest/globals';
import {
  createDatabaseConfig,
  databaseConfig,
  parseDatabaseUrl,
  resolveDatabaseUrl,
} from './database.config';

describe('database config', () => {
  describe('resolveDatabaseUrl', () => {
    it('uses DATABASE_URL when provided directly', () => {
      const url =
        'postgresql://myuser:mypass@remote-host:5433/hiresense_prod?schema=custom';
      expect(resolveDatabaseUrl({ DATABASE_URL: url })).toBe(url);
    });

    it('trims DATABASE_URL before parsing', () => {
      const url =
        'postgresql://admin:secret@postgres-db:5432/main?schema=public';
      expect(resolveDatabaseUrl({ DATABASE_URL: `  ${url}  ` })).toBe(url);
    });

    it('synthesizes a connection string from BACKEND_DATABASE_* variables', () => {
      const env = {
        BACKEND_DATABASE_HOST: 'cluster.postgres.internal',
        BACKEND_DATABASE_PORT: '5434',
        BACKEND_DATABASE_USER: 'app_user',
        BACKEND_DATABASE_PASSWORD: 'app_password',
        BACKEND_DATABASE_NAME: 'hiresense_cluster',
        BACKEND_DATABASE_SCHEMA: 'tenant_1',
      };

      const resolved = resolveDatabaseUrl(env);
      expect(resolved).toBe(
        'postgresql://app_user:app_password@cluster.postgres.internal:5434/hiresense_cluster?schema=tenant_1',
      );
    });

    it('uses defaults for omitted BACKEND_DATABASE_* connection fields', () => {
      const env = {
        BACKEND_DATABASE_HOST: 'pg.local',
        BACKEND_DATABASE_PORT: '5432',
      };

      const resolved = resolveDatabaseUrl(env);
      expect(resolved).toBe(
        'postgresql://postgres@pg.local:5432/hiresense?schema=public',
      );
    });

    it('handles special characters in user and password', () => {
      const env = {
        BACKEND_DATABASE_HOST: 'localhost',
        BACKEND_DATABASE_USER: 'user@domain.com',
        BACKEND_DATABASE_PASSWORD: 'p@ss:word/special#',
        BACKEND_DATABASE_NAME: 'mydb',
      };

      const resolved = resolveDatabaseUrl(env);
      expect(resolved).toBe(
        'postgresql://user%40domain.com:p%40ss%3Aword%2Fspecial%23@localhost:5432/mydb?schema=public',
      );
    });

    it('appends sslmode when BACKEND_DATABASE_SSLMODE is specified', () => {
      const env = {
        BACKEND_DATABASE_HOST: 'cloud.db',
        BACKEND_DATABASE_USER: 'admin',
        BACKEND_DATABASE_PASSWORD: 'secret',
        BACKEND_DATABASE_NAME: 'prod_db',
        BACKEND_DATABASE_SSLMODE: 'require',
      };

      const resolved = resolveDatabaseUrl(env);
      expect(resolved).toBe(
        'postgresql://admin:secret@cloud.db:5432/prod_db?schema=public&sslmode=require',
      );
    });

    it('returns undefined when no database variables are provided', () => {
      expect(resolveDatabaseUrl({})).toBeUndefined();
    });

    it('encodes reserved characters once and round-trips them through the parser', () => {
      const env = {
        BACKEND_DATABASE_HOST: 'postgres',
        BACKEND_DATABASE_PORT: '5432',
        BACKEND_DATABASE_USER: 'user@corp:x',
        BACKEND_DATABASE_PASSWORD: 'p@ss:w/rd#?%&=+ ',
        BACKEND_DATABASE_NAME: 'hire sense/db',
        BACKEND_DATABASE_SCHEMA: 'tenant 1',
      };
      const resolved = resolveDatabaseUrl(env)!;
      expect(resolved).toBe(
        'postgresql://user%40corp%3Ax:p%40ss%3Aw%2Frd%23%3F%25%26%3D%2B%20@postgres:5432/hire%20sense%2Fdb?schema=tenant%201',
      );
      const url = new URL(resolved);
      expect(decodeURIComponent(url.username)).toBe(env.BACKEND_DATABASE_USER);
      expect(decodeURIComponent(url.password)).toBe(
        env.BACKEND_DATABASE_PASSWORD,
      );
      expect(parseDatabaseUrl(resolved)).toMatchObject({
        host: 'postgres',
        user: env.BACKEND_DATABASE_USER,
        database: env.BACKEND_DATABASE_NAME,
        schema: env.BACKEND_DATABASE_SCHEMA,
      });
    });

    it('prefers an explicit DATABASE_URL over BACKEND_DATABASE_* fields', () => {
      const url =
        'postgresql://ext:pw@external.example:5432/ext_db?sslmode=require';
      expect(
        resolveDatabaseUrl({
          DATABASE_URL: url,
          BACKEND_DATABASE_HOST: 'postgres',
          BACKEND_DATABASE_NAME: 'hiresense',
        }),
      ).toBe(url);
    });
  });

  describe('parseDatabaseUrl', () => {
    it('parses components from a full connection string', () => {
      const parsed = parseDatabaseUrl(
        'postgresql://app_user:app_pass@myhost:5433/hiresense_db?schema=public',
      );

      expect(parsed).toEqual({
        host: 'myhost',
        port: 5433,
        user: 'app_user',
        database: 'hiresense_db',
        schema: 'public',
      });
    });

    it('handles malformed url gracefully', () => {
      expect(parseDatabaseUrl('not-a-valid-url')).toEqual({});
    });
  });

  describe('createDatabaseConfig', () => {
    const environment = {
      DATABASE_URL: 'postgresql://tester:secret@testhost:5432/testdb',
      API_DATABASE_POOL_MAX: '5',
      WORKER_DATABASE_POOL_MAX: '3',
      OPS_DATABASE_POOL_MAX: '2',
    };

    it.each([
      ['api', 5],
      ['worker', 3],
      ['ops', 2],
    ] as const)('selects the %s runtime pool', (scope, expected) => {
      expect(
        createDatabaseConfig(scope, environment).database.maxConnections,
      ).toBe(expected);
    });

    it('does not borrow another runtime pool setting', () => {
      expect(
        createDatabaseConfig('worker', { API_DATABASE_POOL_MAX: '9' }).database
          .maxConnections,
      ).toBe(10);
      expect(
        createDatabaseConfig('ops', { WORKER_DATABASE_POOL_MAX: '9' }).database
          .maxConnections,
      ).toBe(4);
    });

    it.each(['api', 'worker', 'ops'] as const)(
      'names the %s runtime pool in validation errors',
      (scope) => {
        const key = `${scope.toUpperCase()}_DATABASE_POOL_MAX`;
        expect(() => createDatabaseConfig(scope, { [key]: '0' })).toThrow(
          `${key} must be a positive integer`,
        );
      },
    );
  });

  describe('databaseConfig', () => {
    it('returns database config object matching Nest format', () => {
      const originalEnv = process.env.DATABASE_URL;
      try {
        process.env.DATABASE_URL =
          'postgresql://tester:secret@testhost:5432/testdb?schema=test_schema';
        const config = databaseConfig();
        expect(config.database.url).toBe(process.env.DATABASE_URL);
        expect(config.database.host).toBe('testhost');
        expect(config.database.port).toBe(5432);
        expect(config.database.user).toBe('tester');
        expect(config.database.name).toBe('testdb');
        expect(config.database.schema).toBe('test_schema');
        expect(config.database.timezone).toBe('UTC');
      } finally {
        if (originalEnv === undefined) delete process.env.DATABASE_URL;
        else process.env.DATABASE_URL = originalEnv;
      }
    });
  });
});
