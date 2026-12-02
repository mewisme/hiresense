import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const DIGEST_PATTERN = /@sha256:[a-f0-9]{64}$/;
const dockerfiles = [
  'apps/api/Dockerfile',
  'apps/web/Dockerfile',
  'apps/ai/Dockerfile',
  'apps/ai-rust/Dockerfile',
];

for (const file of dockerfiles) validateDockerfile(file);

const compose = JSON.parse(
  execFileSync('docker', ['compose', '--profile', 'prod', 'config', '--format', 'json'], {
    encoding: 'utf8',
  }),
);

for (const serviceName of ['postgres', 'valkey']) {
  const image = compose.services?.[serviceName]?.image;
  if (typeof image !== 'string' || !DIGEST_PATTERN.test(image)) {
    throw new Error(`${serviceName} production image must be pinned by sha256 digest`);
  }
}

// The observability overlay needs its own required inputs; placeholders suffice to render images.
const observability = JSON.parse(
  execFileSync(
    'docker',
    [
      'compose',
      '-f',
      'compose.yaml',
      '-f',
      'compose.observability.yaml',
      '--profile',
      'prod',
      '--profile',
      'observability',
      'config',
      '--format',
      'json',
    ],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        GF_SECURITY_ADMIN_PASSWORD: process.env.GF_SECURITY_ADMIN_PASSWORD || 'validation-only',
        AI_SERVICE_API_KEY: process.env.AI_SERVICE_API_KEY || 'validation-only',
      },
    },
  ),
);
for (const serviceName of ['prometheus', 'grafana']) {
  const image = observability.services?.[serviceName]?.image;
  if (typeof image !== 'string' || !DIGEST_PATTERN.test(image)) {
    throw new Error(`${serviceName} observability image must be pinned by sha256 digest`);
  }
}

console.log('Production and observability images are pinned by immutable sha256 digests.');

function validateDockerfile(file) {
  const stages = new Set();
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const match = /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i.exec(line.trim());
    if (!match) continue;
    const [, source, stage] = match;
    if (!stages.has(source) && !DIGEST_PATTERN.test(source)) {
      throw new Error(`${file} base image ${source} must be pinned by sha256 digest`);
    }
    if (stage) stages.add(stage);
  }
}
