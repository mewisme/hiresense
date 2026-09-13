import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function renderCompose(files = []) {
  const fileArgs = files.flatMap((file) => ['-f', file]);
  return JSON.parse(
    execFileSync(
      'docker',
      ['compose', ...fileArgs, '--profile', 'prod', 'config', '--format', 'json'],
      { cwd: process.cwd(), encoding: 'utf8' },
    ),
  );
}

const config = renderCompose();
const gpuConfig = renderCompose(['compose.yaml', 'compose.gpu.yaml']);
const composeSource = readFileSync('compose.yaml', 'utf8');
const requiredServices = ['postgres', 'valkey', 'ai', 'api', 'worker', 'web'];

if (/POSTGRES_PASSWORD:\s*\$\{POSTGRES_PASSWORD:-[^}]+\}/.test(composeSource))
  throw new Error('Production Compose must not provide a default PostgreSQL password');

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

if ((config.services?.postgres?.ports ?? []).length > 0)
  throw new Error('Production Postgres must not publish a host port');
if ((config.services?.ai?.ports ?? []).length > 0)
  throw new Error('Production AI must not publish a host port');
if ((config.services?.valkey?.ports ?? []).length > 0)
  throw new Error('Production Valkey must not publish a host port');
if ((config.services?.worker?.ports ?? []).length > 0)
  throw new Error('Production worker must not publish a host port');
if (config.services?.ai?.build?.args?.AI_TORCH_EXTRA !== 'cpu')
  throw new Error('Default production AI image must use the CPU PyTorch extra');
if (gpuConfig.services?.ai?.build?.args?.AI_TORCH_EXTRA !== 'cuda')
  throw new Error('GPU production override must use the CUDA PyTorch extra');
if (gpuConfig.services?.ai?.image !== 'hiresense-ai:cuda-local')
  throw new Error('GPU production override must use a distinct CUDA image tag');
if ((gpuConfig.services?.ai?.gpus ?? []).length === 0)
  throw new Error('GPU production override must request GPU access');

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
requireHealthyDependency('web', 'api');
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
if (config.services?.web?.depends_on?.worker)
  throw new Error('Web lifecycle must not depend on the worker service');

console.log('Production Compose restart, health, and persistence invariants are valid.');
