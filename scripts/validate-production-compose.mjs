import { execFileSync } from 'node:child_process';

const raw = execFileSync('docker', ['compose', '--profile', 'prod', 'config', '--format', 'json'], {
  cwd: process.cwd(),
  encoding: 'utf8',
});
const config = JSON.parse(raw);
const requiredServices = ['postgres', 'ai', 'api', 'web'];

for (const name of requiredServices) {
  const service = config.services?.[name];
  if (!service) throw new Error(`Missing production service: ${name}`);
  if (service.restart !== 'unless-stopped')
    throw new Error(`${name} must use restart: unless-stopped`);
  if (!service.healthcheck) throw new Error(`${name} must define a healthcheck`);
}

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
