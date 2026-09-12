import { execFileSync } from 'node:child_process';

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
const requiredServices = ['postgres', 'ai', 'api', 'web'];

for (const name of requiredServices) {
  const service = config.services?.[name];
  if (!service) throw new Error(`Missing production service: ${name}`);
  if (service.restart !== 'unless-stopped')
    throw new Error(`${name} must use restart: unless-stopped`);
  if (!service.healthcheck) throw new Error(`${name} must define a healthcheck`);
}

if ((config.services?.postgres?.ports ?? []).length > 0)
  throw new Error('Production Postgres must not publish a host port');
if ((config.services?.ai?.ports ?? []).length > 0)
  throw new Error('Production AI must not publish a host port');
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

requireVolume('postgres', 'postgres_data', '/var/lib/postgresql');
requireVolume('ai', 'ai_model_cache', '/models');
requireHealthyDependency('api', 'postgres');
requireHealthyDependency('api', 'ai');
requireHealthyDependency('web', 'api');

console.log('Production Compose restart, health, and persistence invariants are valid.');
