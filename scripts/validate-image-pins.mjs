import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const DIGEST_PATTERN = /@sha256:[a-f0-9]{64}$/;
const dockerfiles = ['apps/api/Dockerfile', 'apps/web/Dockerfile', 'apps/ai/Dockerfile'];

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

console.log('Production external images are pinned by immutable sha256 digests.');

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
