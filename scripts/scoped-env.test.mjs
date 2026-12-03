import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse as parseYaml } from 'yaml';
import { configToEnvironment, schemaVariables } from './config-schema.mjs';
import {
  buildScopedEnvironment,
  buildServiceEnvironments,
  loadScopedEnvironment,
  repositoryRoot,
  writeServiceEnvFiles,
} from './scoped-env.mjs';

const settings = {
  PATH: process.env.PATH,
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://test:password@localhost/test',
  API_AUTH_JWT_ACCESS_SECRET: 'api-only-secret',
  BACKEND_EMAIL_RESEND_API_KEY: 'email-only-secret',
  BACKEND_EMAIL_FROM: 'HireSense <noreply@hiresense.example>',
  BACKEND_EMAIL_WEB_PUBLIC_URL: 'https://hiresense.example',
  BACKEND_PUSH_VAPID_PUBLIC_KEY: 'public-push-key',
  BACKEND_PUSH_VAPID_PRIVATE_KEY: 'private-push-key',
  BACKEND_PUSH_VAPID_SUBJECT: 'mailto:ops@hiresense.example',
  BACKEND_NOTIFICATIONS_ENABLED: 'true',
  API_EMAIL_VERIFICATION_TTL_HOURS: '24',
  API_RATE_LIMIT_EXPENSIVE_MAX: '15',
  API_DATABASE_POOL_MAX: '5',
  API_DISABLE_DEV_ENDPOINTS: 'true',
  WORKER_DATABASE_POOL_MAX: '3',
  WORKER_QUEUE_CONCURRENCY: '2',
  WORKER_NOTIFICATIONS_CONCURRENCY: '10',
  WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS: '5000',
  BACKEND_STORAGE_R2_SECRET_ACCESS_KEY: 'backend-only-secret',
  BACKEND_AI_BASE_URL: 'http://localhost:8000',
  BACKEND_DATABASE_HOST: 'localhost',
  AI_SERVICE_API_KEY: 'shared-service-secret',
  AI_LLM_MODEL: 'test/model',
  AI_EMBEDDING_DEVICE: 'cuda',
  HF_TOKEN: 'ai-download-secret',
  UV_CACHE_DIR: 'ai-cache',
  WEB_API_INTERNAL_URL: 'http://localhost:4000',
  NEXT_PUBLIC_API_URL: '/api',
  INFRA_POSTGRES_DB: 'test',
  INFRA_API_PUBLISHED_PORT: '14000',
  OPS_BACKUP_ENABLED: 'true',
  PGPASSWORD: 'native-cli-secret',
  UNRELATED_SECRET: 'must-not-reach-child',
};

test('web receives public/server config without inherited backend or model secrets', () => {
  const selected = buildScopedEnvironment('web', settings);
  assert.deepEqual(Object.keys(selected).sort(), [
    'NEXT_PUBLIC_API_URL',
    'NODE_ENV',
    'PATH',
    'WEB_API_INTERNAL_URL',
  ]);
  assert.equal(selected.WEB_API_INTERNAL_URL, 'http://localhost:4000');
});

test('worker receives shared integrations and its pool but no HTTP-only configuration', () => {
  const selected = buildScopedEnvironment('worker', settings);
  assert.equal(selected.WORKER_DATABASE_POOL_MAX, '3');
  assert.equal(selected.WORKER_QUEUE_CONCURRENCY, '2');
  assert.equal(selected.BACKEND_STORAGE_R2_SECRET_ACCESS_KEY, 'backend-only-secret');
  assert.equal(selected.AI_SERVICE_API_KEY, 'shared-service-secret');
  assert.equal(selected.BACKEND_EMAIL_RESEND_API_KEY, 'email-only-secret');
  assert.equal(selected.BACKEND_EMAIL_FROM, settings.BACKEND_EMAIL_FROM);
  assert.equal(selected.BACKEND_EMAIL_WEB_PUBLIC_URL, settings.BACKEND_EMAIL_WEB_PUBLIC_URL);
  assert.equal(selected.BACKEND_PUSH_VAPID_PRIVATE_KEY, 'private-push-key');
  assert.equal(selected.WORKER_NOTIFICATIONS_CONCURRENCY, '10');
  assert.equal(selected.WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS, '5000');
  for (const name of [
    'API_AUTH_JWT_ACCESS_SECRET',
    'API_EMAIL_VERIFICATION_TTL_HOURS',
    'API_RATE_LIMIT_EXPENSIVE_MAX',
    'API_DATABASE_POOL_MAX',
    'API_DISABLE_DEV_ENDPOINTS',
    'AI_LLM_MODEL',
    'HF_TOKEN',
  ]) {
    assert.equal(selected[name], undefined, name);
  }
  const api = buildScopedEnvironment('api', settings);
  assert.equal(api.API_AUTH_JWT_ACCESS_SECRET, 'api-only-secret');
  assert.equal(api.API_DATABASE_POOL_MAX, '5');
  assert.equal(api.BACKEND_EMAIL_RESEND_API_KEY, 'email-only-secret');
  assert.equal(api.BACKEND_PUSH_VAPID_PRIVATE_KEY, 'private-push-key');
  assert.equal(api.WORKER_NOTIFICATIONS_CONCURRENCY, undefined);
  assert.equal(api.WORKER_DATABASE_POOL_MAX, undefined);
});

test('AI retains model download/tool context without database or storage credentials', () => {
  const selected = buildScopedEnvironment('ai', settings);
  assert.equal(selected.AI_EMBEDDING_DEVICE, 'cuda');
  assert.equal(selected.HF_TOKEN, 'ai-download-secret');
  assert.equal(selected.UV_CACHE_DIR, 'ai-cache');
  assert.equal(selected.AI_SERVICE_API_KEY, 'shared-service-secret');
  assert.equal(selected.API_DISABLE_DEV_ENDPOINTS, 'true');
  for (const name of [
    'DATABASE_URL',
    'API_AUTH_JWT_ACCESS_SECRET',
    'BACKEND_STORAGE_R2_SECRET_ACCESS_KEY',
    'BACKEND_EMAIL_RESEND_API_KEY',
    'BACKEND_PUSH_VAPID_PRIVATE_KEY',
    'PGPASSWORD',
    'UNRELATED_SECRET',
  ]) {
    assert.equal(selected[name], undefined, name);
  }
});

test('database tools receive connection settings, not other backend credentials', () => {
  const selected = buildScopedEnvironment('database', settings);
  assert.deepEqual(Object.keys(selected).sort(), [
    'BACKEND_DATABASE_HOST',
    'DATABASE_URL',
    'NODE_ENV',
    'PATH',
  ]);
  const ops = buildScopedEnvironment('ops', settings);
  assert.equal(ops.PGPASSWORD, 'native-cli-secret');
  assert.equal(ops.INFRA_POSTGRES_DB, 'test');
  assert.equal(ops.INFRA_API_PUBLISHED_PORT, undefined);
  assert.equal(ops.API_AUTH_JWT_ACCESS_SECRET, undefined);
  assert.equal(ops.BACKEND_NOTIFICATIONS_ENABLED, 'true');
  assert.equal(ops.BACKEND_STORAGE_R2_SECRET_ACCESS_KEY, 'backend-only-secret');
  for (const key of Object.keys(settings).filter((key) =>
    /^(BACKEND_EMAIL_|BACKEND_PUSH_)/.test(key),
  )) {
    assert.equal(ops[key], undefined, key);
    assert.equal(buildScopedEnvironment('compose', settings)[key], settings[key], key);
  }
});

const backendAiSecrets = {
  BACKEND_AI_API_KEY: 'shared-remote-secret',
  BACKEND_AI_LLM_API_KEY: 'llm-remote-secret',
  BACKEND_AI_OCR_API_KEY: 'ocr-remote-secret',
  BACKEND_AI_EMBEDDING_API_KEY: 'embedding-remote-secret',
};
const backendAiSettings = {
  ...backendAiSecrets,
  BACKEND_AI_API_BASE_URL: 'https://provider.example/v1',
  BACKEND_AI_API_PROVIDER: 'anthropic',
  BACKEND_AI_LLM_PROVIDER: 'auto',
  BACKEND_AI_LLM_API_MAX_TOKENS: '4096',
  BACKEND_AI_OCR_HTTP_OCR_URL: 'http://ocr.internal:9000/ocr',
  BACKEND_AI_EMBEDDING_API_MODEL: 'text-embedding-x',
};

test('API and worker receive BACKEND_AI_* remote settings and secrets; AI and web do not', () => {
  const inherited = { ...settings, ...backendAiSettings };
  for (const scope of ['api', 'worker']) {
    const selected = buildScopedEnvironment(scope, inherited);
    for (const [name, value] of Object.entries(backendAiSettings)) {
      assert.equal(selected[name], value, `${scope} ${name}`);
    }
  }
  for (const scope of ['ai', 'web', 'database']) {
    const selected = buildScopedEnvironment(scope, inherited);
    for (const name of Object.keys(backendAiSettings)) {
      assert.equal(selected[name], undefined, `${scope} ${name}`);
    }
  }
  const ops = buildScopedEnvironment('ops', inherited);
  for (const name of Object.keys(backendAiSecrets)) {
    assert.equal(ops[name], undefined, `ops ${name}`);
    assert.equal(buildScopedEnvironment('compose', inherited)[name], backendAiSecrets[name], name);
  }
});

test('System One settings and key reach API, worker and compose only', () => {
  const systemOne = {
    BACKEND_SYSTEMONE_ENABLED: 'true',
    BACKEND_SYSTEMONE_API_KEY: 'systemone-secret',
    BACKEND_SYSTEMONE_API_MODEL: 'jev-1.14.0',
  };
  const inherited = { ...settings, ...systemOne };
  for (const scope of ['api', 'worker', 'compose']) {
    const selected = buildScopedEnvironment(scope, inherited);
    for (const [name, value] of Object.entries(systemOne)) {
      assert.equal(selected[name], value, `${scope} ${name}`);
    }
  }
  // Ops tools (seeding, offline evaluation) never send resume text to a remote verifier.
  for (const scope of ['ai', 'web', 'database', 'ops']) {
    const selected = buildScopedEnvironment(scope, inherited);
    for (const name of Object.keys(systemOne)) {
      assert.equal(selected[name], undefined, `${scope} ${name}`);
    }
  }
});

test('local AI runtime settings reach the AI service but not API or worker', () => {
  const inherited = {
    ...settings,
    AI_LLM_MAX_OUTPUT_TOKENS: '8192',
    AI_LLM_MAX_REQUEST_TIMEOUT_SECONDS: '300',
    AI_OCR_MAX_IMAGE_PIXELS: '25000000',
    AI_OCR_MAX_DOCUMENT_PIXELS: '100000000',
  };
  const localNames = [
    'AI_LLM_MODEL',
    'AI_EMBEDDING_DEVICE',
    'AI_LLM_MAX_OUTPUT_TOKENS',
    'AI_LLM_MAX_REQUEST_TIMEOUT_SECONDS',
    'AI_OCR_MAX_IMAGE_PIXELS',
    'AI_OCR_MAX_DOCUMENT_PIXELS',
  ];
  const ai = buildScopedEnvironment('ai', inherited);
  for (const name of localNames) assert.equal(ai[name], inherited[name], name);
  for (const scope of ['api', 'worker']) {
    const selected = buildScopedEnvironment(scope, inherited);
    for (const name of localNames) assert.equal(selected[name], undefined, `${scope} ${name}`);
    // The shared service-auth key is the only AI_* name backend processes receive.
    assert.equal(selected.AI_SERVICE_API_KEY, 'shared-service-secret');
  }
});

test('config.yml values override inherited settings without expanding literal secrets', () => {
  const root = mkdtempSync(join(tmpdir(), 'hiresense-config-'));
  try {
    writeFileSync(
      join(root, 'config.yml'),
      [
        'web:',
        '  apiInternalUrl: http://localhost:4400',
        'api:',
        '  auth:',
        '    jwt:',
        '      accessSecret: "literal$SECRET#value=kept"',
        '',
      ].join('\n'),
    );
    assert.equal(
      loadScopedEnvironment('web', { inherited: settings, root }).WEB_API_INTERNAL_URL,
      'http://localhost:4400',
    );
    assert.equal(
      loadScopedEnvironment('api', { inherited: settings, root }).API_AUTH_JWT_ACCESS_SECRET,
      'literal$SECRET#value=kept',
    );
    assert.equal(
      loadScopedEnvironment('web', { inherited: settings, root }).API_AUTH_JWT_ACCESS_SECRET,
      undefined,
    );
    for (const inherited of [
      { ...settings, CI: 'true' },
      { ...settings, NODE_ENV: 'production' },
    ]) {
      assert.equal(
        loadScopedEnvironment('web', { inherited, root }).WEB_API_INTERNAL_URL,
        'http://localhost:4400',
      );
      assert.equal(
        loadScopedEnvironment('web', { inherited, root: join(root, 'injected-only') })
          .WEB_API_INTERNAL_URL,
        settings.WEB_API_INTERNAL_URL,
      );
    }
    assert.throws(
      () =>
        loadScopedEnvironment('web', {
          inherited: settings,
          root,
          configFile: 'missing.yml',
        }),
      { code: 'ENOENT' },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a root .env file is never read', () => {
  const root = mkdtempSync(join(tmpdir(), 'hiresense-no-dotenv-'));
  try {
    writeFileSync(join(root, '.env'), 'WEB_API_INTERNAL_URL=http://ignored:1\nAPI_PORT=1\n');
    writeFileSync(join(root, 'config.yml'), 'api:\n  databasePoolMax: 9\n');
    const web = loadScopedEnvironment('web', { inherited: { PATH: 'p' }, root });
    assert.equal(web.WEB_API_INTERNAL_URL, undefined);
    const api = loadScopedEnvironment('api', { inherited: { PATH: 'p' }, root });
    assert.equal(api.API_PORT, undefined);
    assert.equal(api.API_DATABASE_POOL_MAX, '9');
    assert.equal(
      loadScopedEnvironment('api', { inherited: { PATH: 'p' }, root: join(root, 'absent') })
        .API_DATABASE_POOL_MAX,
      undefined,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('launcher filters inherited and file secrets in an actual child and preserves arguments', () => {
  const root = mkdtempSync(join(tmpdir(), 'hiresense-env-child-'));
  try {
    const configFile = join(root, 'config.yml');
    writeFileSync(
      configFile,
      [
        'web:',
        '  apiInternalUrl: http://localhost:4400',
        'backend:',
        '  email:',
        '    resendApiKey: file-secret',
        '',
      ].join('\n'),
    );
    const args = ['argument with spaces', 'a&b|c', 'quote"kept'];
    const code =
      'console.log(JSON.stringify({url:process.env.WEB_API_INTERNAL_URL,secret:process.env.BACKEND_EMAIL_RESEND_API_KEY,db:process.env.DATABASE_URL,args:process.argv.slice(1)}))';
    const result = spawnSync(
      process.execPath,
      [
        join(repositoryRoot, 'scripts/run-scoped-env.mjs'),
        'web',
        '--config',
        configFile,
        '--',
        'node',
        '-e',
        code,
        ...args,
      ],
      { env: { ...process.env, ...settings }, encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { url: 'http://localhost:4400', args });
    const failed = spawnSync(
      process.execPath,
      [
        join(repositoryRoot, 'scripts/run-scoped-env.mjs'),
        'web',
        '--config',
        configFile,
        '--',
        'node',
        '-e',
        'process.exit(7)',
      ],
      { env: process.env, encoding: 'utf8' },
    );
    assert.equal(failed.status, 7, failed.stderr);
    const unknown = spawnSync(
      process.execPath,
      [
        join(repositoryRoot, 'scripts/run-scoped-env.mjs'),
        'web',
        '--bogus',
        '--',
        'node',
        '-e',
        '0',
      ],
      { env: process.env, encoding: 'utf8' },
    );
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /Unknown launcher option: --bogus/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('config.yml overrides inherited settings per variable and feeds the same scoped environment', () => {
  const root = mkdtempSync(join(tmpdir(), 'hiresense-config-'));
  try {
    writeFileSync(
      join(root, 'config.yml'),
      [
        'api:',
        '  port: 4500',
        '  auth:',
        '    jwt:',
        '      accessSecret: yaml-secret',
        'backend:',
        '  ai:',
        '    llm:',
        '      remote:',
        '        budgetRatio: 0.5',
        '  notifications:',
        '    enabled: true',
        'web:',
        '  publicApiUrl: null',
        '',
      ].join('\n'),
    );
    const inherited = {
      PATH: 'p',
      API_PORT: '4000',
      DATABASE_URL: 'postgresql://inherited',
      WORKER_QUEUE_CONCURRENCY: '2',
    };
    const api = loadScopedEnvironment('api', { inherited, root });
    assert.equal(api.API_PORT, '4500');
    assert.equal(api.DATABASE_URL, 'postgresql://inherited');
    assert.equal(api.API_AUTH_JWT_ACCESS_SECRET, 'yaml-secret');
    assert.equal(api.BACKEND_AI_LLM_API_BUDGET_RATIO, '0.5');
    assert.equal(api.BACKEND_NOTIFICATIONS_ENABLED, 'true');
    assert.equal(api.WORKER_QUEUE_CONCURRENCY, undefined);
    const web = loadScopedEnvironment('web', { inherited: { PATH: 'p' }, root });
    assert.equal(web.NEXT_PUBLIC_API_URL, undefined);
    assert.equal(web.API_AUTH_JWT_ACCESS_SECRET, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('config.yml rejects unknown keys, misplaced shapes and missing explicit files', () => {
  const root = mkdtempSync(join(tmpdir(), 'hiresense-config-'));
  try {
    const load = (yaml, options = {}) => {
      writeFileSync(join(root, 'config.yml'), yaml);
      return loadScopedEnvironment('api', { inherited: {}, root, ...options });
    };
    assert.throws(() => load('api:\n  prot: 1\n'), /Unknown config key: api\.prot/);
    assert.throws(() => load('api:\n  port:\n    - 1\n'), /api\.port must be a scalar/);
    assert.throws(() => load('api: 4000\n'), /api must be a mapping/);
    assert.throws(() => load('- a\n'), /root must be a mapping/);
    assert.throws(() => load('', { configFile: 'missing.yml' }), /ENOENT/);
    assert.deepEqual(load(''), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('config.example.yml only uses schema keys', () => {
  const schema = schemaVariables();
  assert.equal(new Set(schema).size, schema.length, 'duplicate schema leaf');
  // configToEnvironment throws on any key that is not a schema leaf.
  const template = configToEnvironment(
    parseYaml(readFileSync(join(repositoryRoot, 'config.example.yml'), 'utf8'), { schema: 'core' }),
  );
  for (const name of Object.keys(template)) assert.ok(schema.includes(name), name);
});

test("service env files carry only that service's variables, quoted literally", () => {
  const compose = buildScopedEnvironment('compose', {
    PATH: process.env.PATH,
    API_AUTH_JWT_ACCESS_SECRET: 'api-secret',
    WORKER_QUEUE_CONCURRENCY: '3',
    BACKEND_EMAIL_FROM: 'HireSense <noreply@example.com>',
    BACKEND_STORAGE_R2_SECRET_ACCESS_KEY: 'p@ss "w"\\$HOME #x\nline2',
    AI_SERVICE_API_KEY: 'service-key',
    AI_LLM_ENABLED: 'true',
    INFRA_POSTGRES_PASSWORD: 'db-password',
    NEXT_PUBLIC_API_URL: 'https://app.example.com',
    DATABASE_URL: 'postgresql://never@localhost/db',
  });
  const services = buildServiceEnvironments(compose);
  assert.deepEqual(Object.keys(services.api).sort(), [
    'AI_SERVICE_API_KEY',
    'API_AUTH_JWT_ACCESS_SECRET',
    'BACKEND_EMAIL_FROM',
    'BACKEND_STORAGE_R2_SECRET_ACCESS_KEY',
  ]);
  assert.deepEqual(Object.keys(services.worker).sort(), [
    'AI_SERVICE_API_KEY',
    'BACKEND_EMAIL_FROM',
    'BACKEND_STORAGE_R2_SECRET_ACCESS_KEY',
    'WORKER_QUEUE_CONCURRENCY',
  ]);
  assert.deepEqual(Object.keys(services.ai).sort(), ['AI_LLM_ENABLED', 'AI_SERVICE_API_KEY']);

  const directory = mkdtempSync(join(tmpdir(), 'hiresense-service-env-'));
  try {
    writeServiceEnvFiles(directory, compose);
    const api = readFileSync(join(directory, 'api.env'), 'utf8');
    assert.match(api, /^BACKEND_EMAIL_FROM="HireSense <noreply@example.com>"$/m);
    // One physical line per variable: quote, backslash, dollar and newline are escaped.
    assert.match(
      api,
      /^BACKEND_STORAGE_R2_SECRET_ACCESS_KEY="p@ss \\"w\\"\\\\\\\$HOME #x\\nline2"$/m,
    );
    assert.doesNotMatch(readFileSync(join(directory, 'ai.env'), 'utf8'), /JWT|INFRA_|DATABASE_URL/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
