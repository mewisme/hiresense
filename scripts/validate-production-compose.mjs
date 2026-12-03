import { readFileSync } from 'node:fs';
import { composeFile, renderCompose as renderComposeWith } from './render-compose.mjs';

// Compose gets every value from the process environment only (the project has no .env), so the
// rendered model reflects compose.example.yml defaults plus the environment passed in.
// Deployment inputs whose compose defaults are asserted below must not leak in from the caller.
const baseEnvironment = { ...process.env };
for (const key of [
  'API_DISABLE_DEV_ENDPOINTS',
  'BACKEND_VALKEY_URL',
  'BACKEND_VALKEY_HOST',
  'BACKEND_VALKEY_PORT',
  'BACKEND_VALKEY_TLS',
  'DATABASE_URL',
  'INFRA_POSTGRES_USER',
  'INFRA_POSTGRES_DB',
])
  delete baseEnvironment[key];

// Deployment inputs a production config.yml supplies. Compose and the service env files only carry
// what the launcher is given, so the invariants below are checked against this fixture; real
// values (CI sets some of them) win.
const deploymentInputs = {
  INFRA_POSTGRES_PASSWORD: 'validation-only-postgres-password',
  AI_SERVICE_API_KEY: 'validation-only-ai-service-api-key-0000',
  API_CORS_ALLOWED_ORIGINS: 'https://hiresense.example',
  API_DATABASE_POOL_MAX: '4',
  WORKER_DATABASE_POOL_MAX: '4',
  WORKER_NOTIFICATIONS_CONCURRENCY: '10',
  WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS: '5000',
  BACKEND_EMAIL_FROM: 'HireSense <noreply@hiresense.example>',
  BACKEND_EMAIL_WEB_PUBLIC_URL: 'https://hiresense.example',
  BACKEND_EMAIL_RESEND_API_KEY: 'validation-only-resend-key',
  BACKEND_NOTIFICATIONS_ENABLED: 'true',
  BACKEND_NOTIFICATIONS_EMAIL_ENABLED: 'true',
  BACKEND_PUSH_ENABLED: 'true',
  BACKEND_PUSH_VAPID_PUBLIC_KEY: 'validation-only-vapid-public',
  BACKEND_PUSH_VAPID_PRIVATE_KEY: 'validation-only-vapid-private',
  BACKEND_PUSH_VAPID_SUBJECT: 'mailto:ops@hiresense.example',
  BACKEND_AI_API_KEY: 'validation-only-ai-api-key',
  BACKEND_AI_API_BASE_URL: 'https://provider.example/v1',
  BACKEND_AI_LLM_PROVIDER: 'openai-compatible',
  BACKEND_AI_LLM_API_REVISION: 'validation-only',
  BACKEND_AI_EMBEDDING_API_REVISION: 'validation-only',
  BACKEND_SYSTEMONE_ENABLED: 'false',
  BACKEND_SYSTEMONE_API_KEY: 'validation-only-system-one-key',
  BACKEND_SYSTEMONE_API_MODEL: 'jev-1.14.0',
};
for (const [name, value] of Object.entries(deploymentInputs)) baseEnvironment[name] ??= value;

const renderCompose = (profiles, env = baseEnvironment) => renderComposeWith(profiles, env);

const config = renderCompose(['prod']);
const webConfig = renderCompose(['prod', 'web']);
const composeSource = readFileSync(composeFile, 'utf8');
const requiredServices = ['postgres', 'valkey', 'ai', 'api', 'worker'];

if (/POSTGRES_PASSWORD:\s*\$\{INFRA_POSTGRES_PASSWORD:-[^}]+\}/.test(composeSource))
  throw new Error('Production Compose must not provide a default PostgreSQL password');
if (/BACKEND_EMAIL_FROM:\s*\$\{BACKEND_EMAIL_FROM:-[^}]+\}/.test(composeSource))
  throw new Error('Production Compose must not default BACKEND_EMAIL_FROM');
if (/BACKEND_EMAIL_WEB_PUBLIC_URL:\s*\$\{BACKEND_EMAIL_WEB_PUBLIC_URL:-[^}]+\}/.test(composeSource))
  throw new Error('Production Compose must not provide default BACKEND_EMAIL_WEB_PUBLIC_URL');

// Rendered prod config must carry an explicit POSTGRES_PASSWORD (compose.example.yml
// intentionally has no default; dev sets infra.postgres.password in config.yml).
const postgresPassword = config.services?.postgres?.environment?.POSTGRES_PASSWORD ?? '';
if (!postgresPassword)
  throw new Error('INFRA_POSTGRES_PASSWORD must be set for production Compose (no empty default)');

export function validateApiEnvironment(apiEnv) {
  const corsAllowedOrigins = apiEnv?.API_CORS_ALLOWED_ORIGINS ?? '';
  if (!corsAllowedOrigins || !corsAllowedOrigins.trim()) {
    throw new Error('API_CORS_ALLOWED_ORIGINS must be set and non-empty for production Compose');
  }

  const emailFrom = apiEnv?.BACKEND_EMAIL_FROM ?? '';
  if (!emailFrom || !emailFrom.trim()) {
    throw new Error('BACKEND_EMAIL_FROM must be set for production Compose (no empty default)');
  }
  if (/resend\.dev/i.test(emailFrom)) {
    throw new Error(
      'BACKEND_EMAIL_FROM must not use the resend.dev sandbox domain in production Compose',
    );
  }

  const webPublicUrl = apiEnv?.BACKEND_EMAIL_WEB_PUBLIC_URL ?? '';
  if (!webPublicUrl || !webPublicUrl.trim()) {
    throw new Error(
      'BACKEND_EMAIL_WEB_PUBLIC_URL must be set for production Compose (no empty default)',
    );
  }
  if (/localhost|127\.0\.0\.1/i.test(webPublicUrl)) {
    throw new Error(
      'BACKEND_EMAIL_WEB_PUBLIC_URL must not point to localhost in production Compose',
    );
  }
}

// Verify that validation fails fast on unset or sandboxed values:
for (const invalidEnv of [
  { API_CORS_ALLOWED_ORIGINS: '' },
  { BACKEND_EMAIL_FROM: '' },
  { BACKEND_EMAIL_FROM: 'HireSense <onboarding@resend.dev>' },
  { BACKEND_EMAIL_WEB_PUBLIC_URL: '' },
  { BACKEND_EMAIL_WEB_PUBLIC_URL: 'http://localhost:3000' },
]) {
  let failed = false;
  try {
    validateApiEnvironment({
      API_CORS_ALLOWED_ORIGINS: 'https://hiresense.example',
      BACKEND_EMAIL_FROM: 'HireSense <noreply@hiresense.example>',
      BACKEND_EMAIL_WEB_PUBLIC_URL: 'https://hiresense.example',
      ...invalidEnv,
    });
  } catch {
    failed = true;
  }
  if (!failed) {
    throw new Error(
      `Expected validator to fail fast for invalid env: ${JSON.stringify(invalidEnv)}`,
    );
  }
}

validateApiEnvironment(config.services?.api?.environment);

for (const rendered of [config, webConfig]) {
  const apiEnvironment = rendered.services?.api?.environment ?? {};
  const workerEnvironment = rendered.services?.worker?.environment ?? {};
  for (const key of [
    'BACKEND_EMAIL_RESEND_API_KEY',
    'BACKEND_EMAIL_FROM',
    'BACKEND_EMAIL_WEB_PUBLIC_URL',
    'BACKEND_NOTIFICATIONS_ENABLED',
    'BACKEND_NOTIFICATIONS_EMAIL_ENABLED',
    'BACKEND_PUSH_ENABLED',
    'BACKEND_PUSH_VAPID_PUBLIC_KEY',
    'BACKEND_PUSH_VAPID_PRIVATE_KEY',
    'BACKEND_PUSH_VAPID_SUBJECT',
  ]) {
    if (!Object.hasOwn(apiEnvironment, key) || workerEnvironment[key] !== apiEnvironment[key])
      throw new Error(`API and worker must receive the same shared ${key}`);
  }
  for (const key of [
    'BACKEND_AI_API_KEY',
    'BACKEND_AI_API_BASE_URL',
    'BACKEND_SYSTEMONE_ENABLED',
    'BACKEND_SYSTEMONE_API_KEY',
    'BACKEND_SYSTEMONE_API_MODEL',
    'BACKEND_AI_LLM_PROVIDER',
    'BACKEND_AI_LLM_API_REVISION',
    'BACKEND_AI_EMBEDDING_API_REVISION',
  ]) {
    if (!Object.hasOwn(apiEnvironment, key) || workerEnvironment[key] !== apiEnvironment[key])
      throw new Error(`API and worker must receive the same backend AI setting ${key}`);
    if (rendered.services?.ai?.environment && Object.hasOwn(rendered.services.ai.environment, key))
      throw new Error(`ai must not receive backend-owned ${key}`);
  }
  for (const key of [
    'WORKER_NOTIFICATIONS_CONCURRENCY',
    'WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS',
  ]) {
    if (!workerEnvironment[key]) throw new Error(`Worker must receive ${key}`);
  }
  for (const serviceName of ['api', 'worker', 'ai', 'web']) {
    const environment = rendered.services?.[serviceName]?.environment;
    if (!environment) continue;
    const allowed =
      serviceName === 'api'
        ? /^(API_|BACKEND_)/
        : serviceName === 'worker'
          ? /^(WORKER_|BACKEND_)/
          : serviceName === 'ai'
            ? /^AI_/
            : /^(WEB_|NEXT_PUBLIC_)/;
    const shared = new Set(['NODE_ENV']);
    if (serviceName === 'api' || serviceName === 'worker') {
      shared.add('DATABASE_URL');
      shared.add('AI_SERVICE_API_KEY');
    }
    if (serviceName === 'ai') {
      shared.add('HF_HOME');
      shared.add('HUGGINGFACE_HUB_CACHE');
      shared.add('API_DISABLE_DEV_ENDPOINTS');
    }
    if (serviceName === 'web') {
      shared.add('PORT');
      shared.add('HOSTNAME');
    }
    for (const key of Object.keys(environment)) {
      if (!allowed.test(key) && !shared.has(key))
        throw new Error(`${serviceName} must not receive out-of-scope environment key ${key}`);
    }
  }
  for (const [serviceName, poolKey] of [
    ['api', 'API_DATABASE_POOL_MAX'],
    ['worker', 'WORKER_DATABASE_POOL_MAX'],
  ]) {
    if (!rendered.services?.[serviceName]?.environment?.[poolKey])
      throw new Error(`${serviceName} must receive its own ${poolKey}`);
  }
  for (const serviceName of ['api', 'worker', 'ai', 'web', 'migrate']) {
    const environment = rendered.services?.[serviceName]?.environment ?? {};
    if (
      Object.keys(environment).some(
        (key) => key.startsWith('POSTGRES_') || key.startsWith('INFRA_'),
      )
    )
      throw new Error(`${serviceName} must not receive container-native or deployment inputs`);
  }
}

// Database target: migrate, api and worker receive the same BACKEND_DATABASE_* fields and never a
// credential-bearing URI; reserved characters are passed through untouched (the backend resolver
// encodes them once).
const databaseKeys = [
  'BACKEND_DATABASE_HOST',
  'BACKEND_DATABASE_PORT',
  'BACKEND_DATABASE_USER',
  'BACKEND_DATABASE_PASSWORD',
  'BACKEND_DATABASE_NAME',
  'BACKEND_DATABASE_SCHEMA',
];
const reservedFixture = {
  INFRA_POSTGRES_USER: 'app:user@corp',
  INFRA_POSTGRES_PASSWORD: 'p@ss:w/rd#?%&=+ "q"',
  INFRA_POSTGRES_DB: 'hiresense_fixture',
};
const fixtureConfig = renderCompose(['prod'], {
  ...baseEnvironment,
  ...reservedFixture,
});
const expectedDatabase = {
  BACKEND_DATABASE_HOST: 'postgres',
  BACKEND_DATABASE_PORT: '5432',
  BACKEND_DATABASE_USER: reservedFixture.INFRA_POSTGRES_USER,
  BACKEND_DATABASE_PASSWORD: reservedFixture.INFRA_POSTGRES_PASSWORD,
  BACKEND_DATABASE_NAME: reservedFixture.INFRA_POSTGRES_DB,
  BACKEND_DATABASE_SCHEMA: 'public',
};
for (const rendered of [config, webConfig, fixtureConfig]) {
  for (const serviceName of ['migrate', 'api', 'worker']) {
    const environment = rendered.services?.[serviceName]?.environment ?? {};
    if (Object.hasOwn(environment, 'DATABASE_URL'))
      throw new Error(
        `${serviceName} must not receive a credential-bearing DATABASE_URL in base Compose`,
      );
    for (const key of databaseKeys)
      if (!environment[key] || environment[key] !== rendered.services.migrate.environment[key])
        throw new Error(`${serviceName} must receive the same ${key} as migrate`);
  }
}
for (const serviceName of ['migrate', 'api', 'worker']) {
  const environment = fixtureConfig.services?.[serviceName]?.environment ?? {};
  for (const [key, value] of Object.entries(expectedDatabase))
    if (environment[key] !== value)
      throw new Error(`${serviceName} ${key} must carry the unmodified deployment value`);
}
{
  // The encoding the backend resolver applies must round-trip the fixture exactly.
  const encoded = `postgresql://${encodeURIComponent(expectedDatabase.BACKEND_DATABASE_USER)}:${encodeURIComponent(
    expectedDatabase.BACKEND_DATABASE_PASSWORD,
  )}@postgres:5432/${encodeURIComponent(expectedDatabase.BACKEND_DATABASE_NAME)}?schema=public`;
  const url = new URL(encoded);
  if (
    decodeURIComponent(url.username) !== expectedDatabase.BACKEND_DATABASE_USER ||
    decodeURIComponent(url.password) !== expectedDatabase.BACKEND_DATABASE_PASSWORD ||
    decodeURIComponent(url.pathname.slice(1)) !== expectedDatabase.BACKEND_DATABASE_NAME
  )
    throw new Error('Reserved database credential characters must round-trip through the URL');
}
for (const serviceName of ['api', 'ai']) {
  for (const rendered of [config, webConfig]) {
    if (rendered.services?.[serviceName]?.environment?.API_DISABLE_DEV_ENDPOINTS !== 'true')
      throw new Error(`Production ${serviceName} must default API_DISABLE_DEV_ENDPOINTS to true`);
  }
}

for (const name of requiredServices) {
  const service = config.services?.[name];
  if (!service) throw new Error(`Missing production service: ${name}`);
  if (service.restart !== 'unless-stopped')
    throw new Error(`${name} must use restart: unless-stopped`);
  if (!service.healthcheck) throw new Error(`${name} must define a healthcheck`);
}

const migration = config.services?.migrate;
if (!migration) throw new Error('Missing production service: migrate');
if (migration.restart !== 'no')
  throw new Error('migrate must be a one-shot service with restart: no');
if (migration.build?.target !== 'migration')
  throw new Error('migrate must build the API Dockerfile migration target');
if ((migration.ports ?? []).length > 0)
  throw new Error('Production migrate service must not publish a host port');

for (const serviceName of ['postgres', 'valkey']) requireLoopbackPorts(config, serviceName);
if ((config.services?.ai?.ports ?? []).length > 0)
  throw new Error('Production AI must not publish a host port');
if ((config.services?.worker?.ports ?? []).length > 0)
  throw new Error('Production worker must not publish a host port');
if (config.services?.ai?.build?.dockerfile !== 'apps/ai-rust/Dockerfile')
  throw new Error('Production AI must build the Rust service (apps/ai-rust/Dockerfile)');
if (config.services?.ai?.build?.target !== 'runner-cuda')
  throw new Error('Production AI must default to the CUDA target');
if (config.services?.ai?.image !== 'hiresense-ai-rust:cuda-local')
  throw new Error('Production AI must use the CUDA image tag');
if ((config.services?.ai?.gpus ?? []).length === 0)
  throw new Error('Production AI must request GPU access');

function requireVolume(serviceName, source, target) {
  const volumes = config.services?.[serviceName]?.volumes ?? [];
  if (
    !volumes.some(
      (volume) => volume.type === 'volume' && volume.source === source && volume.target === target,
    )
  )
    throw new Error(`${serviceName} must mount ${source} at ${target}`);
}

function requireHealthyDependency(serviceName, dependencyName) {
  const dependency = config.services?.[serviceName]?.depends_on?.[dependencyName];
  if (dependency?.condition !== 'service_healthy')
    throw new Error(`${serviceName} must wait for healthy ${dependencyName}`);
}

function requireCompletedDependency(serviceName, dependencyName) {
  const dependency = config.services?.[serviceName]?.depends_on?.[dependencyName];
  if (dependency?.condition !== 'service_completed_successfully')
    throw new Error(`${serviceName} must wait for completed ${dependencyName}`);
}

requireVolume('postgres', 'postgres_data', '/var/lib/postgresql');
requireVolume('valkey', 'valkey_data', '/data');
requireVolume('ai', 'ai_model_cache', '/models');
requireHealthyDependency('api', 'postgres');
requireHealthyDependency('api', 'ai');
requireHealthyDependency('api', 'valkey');
requireHealthyDependency('worker', 'postgres');
requireHealthyDependency('worker', 'ai');
requireHealthyDependency('worker', 'valkey');
// Web is verified separately in web profile
requireHealthyDependency('migrate', 'postgres');
requireCompletedDependency('api', 'migrate');
requireCompletedDependency('worker', 'migrate');

const valkeyCommand = config.services?.valkey?.command ?? [];
for (const required of [
  '--appendonly',
  'yes',
  '--appendfsync',
  'everysec',
  '--maxmemory-policy',
  'noeviction',
])
  if (!valkeyCommand.includes(required)) throw new Error(`Valkey command must include ${required}`);
if (config.services?.api?.depends_on?.worker)
  throw new Error('API lifecycle must not depend on the worker service');

// Invariants for web profile and loopback API binding
if (config.services?.web) {
  throw new Error('Web service must not be started in default prod profile');
}
// Every published API binding on every production composition must be loopback; a single
// loopback entry next to a public one is not enough.
function requireLoopbackApiPorts(rendered, label) {
  const ports = rendered.services?.api?.ports ?? [];
  if (ports.length === 0) throw new Error(`Production API (${label}) must publish a loopback port`);
  for (const port of ports) {
    const hostIp = typeof port === 'string' ? port.split(':')[0] : (port.host_ip ?? port.host);
    if (hostIp !== '127.0.0.1')
      throw new Error(`Production API (${label}) must bind only to 127.0.0.1 on the host`);
  }
}
requireLoopbackApiPorts(webConfig, 'prod+web');
requireLoopbackApiPorts(config, 'prod');

const webService = webConfig.services?.web;
if (!webService) throw new Error('Missing web service in web profile');
if (webService.restart !== 'unless-stopped')
  throw new Error('web must use restart: unless-stopped');
if (!webService.healthcheck) throw new Error('web must define a healthcheck');
if (webService.depends_on?.api?.condition !== 'service_healthy')
  throw new Error('web must wait for healthy api');
if (webService.depends_on?.worker)
  throw new Error('Web lifecycle must not depend on the worker service');

// Loopback-only host publishing for development infrastructure and the optional observability UIs.
function requireLoopbackPorts(rendered, serviceName) {
  const ports = rendered.services?.[serviceName]?.ports ?? [];
  if (ports.length === 0) throw new Error(`${serviceName} must publish its host port`);
  for (const port of ports) {
    if (port.host_ip !== '127.0.0.1')
      throw new Error(`${serviceName} must publish ${port.target} on 127.0.0.1 only`);
  }
}

const devConfig = renderCompose(['dev']);
requireLoopbackPorts(devConfig, 'postgres');
requireLoopbackPorts(devConfig, 'valkey');
requireLoopbackPorts(devConfig, 'cliproxy');

// Grafana must never fall back to its built-in admin/admin: the container refuses to start without
// a password (Compose cannot require it per profile in a single file).
const observabilityConfig = renderCompose(['prod', 'observability'], {
  ...baseEnvironment,
  GF_SECURITY_ADMIN_PASSWORD: 'validation-only-grafana-admin-password',
  // The AI scrape credential is a Compose secret sourced from this variable; the value is
  // never rendered into the Compose model, so a placeholder is enough for validation.
  AI_SERVICE_API_KEY: process.env.AI_SERVICE_API_KEY || 'validation-only-ai-service-api-key-0000',
});
const grafanaEntrypoint = (observabilityConfig.services?.grafana?.entrypoint ?? []).join(' ');
if (
  !/-n "\$+GF_SECURITY_ADMIN_PASSWORD"/.test(grafanaEntrypoint) ||
  !/exit 1/.test(grafanaEntrypoint)
)
  throw new Error('grafana must refuse to start without GF_SECURITY_ADMIN_PASSWORD');
for (const serviceName of ['prometheus', 'grafana'])
  if (config.services?.[serviceName])
    throw new Error(`${serviceName} must stay out of the prod profile`);
requireLoopbackPorts(observabilityConfig, 'prometheus');
requireLoopbackPorts(observabilityConfig, 'grafana');

function requireBindMount(rendered, serviceName, target) {
  const mounted = (rendered.services?.[serviceName]?.volumes ?? []).some(
    (volume) => volume.type === 'bind' && volume.target === target && volume.read_only === true,
  );
  if (!mounted) throw new Error(`${serviceName} must mount ${target} read-only`);
}

const prometheus = observabilityConfig.services?.prometheus;
if (!(prometheus?.command ?? []).includes('--config.file=/etc/prometheus/prometheus.yml'))
  throw new Error('Prometheus must load /etc/prometheus/prometheus.yml');
requireBindMount(observabilityConfig, 'prometheus', '/etc/prometheus/prometheus.yml');
requireBindMount(observabilityConfig, 'prometheus', '/etc/prometheus/rules.yml');
requireBindMount(observabilityConfig, 'grafana', '/etc/grafana/provisioning/datasources');
requireBindMount(observabilityConfig, 'grafana', '/etc/grafana/provisioning/dashboards');
requireBindMount(
  observabilityConfig,
  'grafana',
  '/var/lib/grafana/dashboards/hiresense-dashboard.json',
);
for (const [serviceName, service] of Object.entries(observabilityConfig.services ?? {})) {
  const hasSecret = (service.secrets ?? []).some(
    (secret) => secret.source === 'ai_service_api_key',
  );
  if (hasSecret !== (serviceName === 'prometheus'))
    throw new Error(
      serviceName === 'prometheus'
        ? 'Prometheus must receive the ai_service_api_key secret'
        : `${serviceName} must not receive the ai_service_api_key secret`,
    );
}

console.log('Production Compose restart, health, and persistence invariants are valid.');
