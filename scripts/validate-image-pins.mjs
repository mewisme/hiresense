import { readFileSync } from 'node:fs';
import { renderCompose } from './render-compose.mjs';

const DIGEST_PATTERN = /@sha256:[a-f0-9]{64}$/;
const dockerfiles = [
  'apps/api/Dockerfile',
  'apps/web/Dockerfile',
  'apps/ai/Dockerfile',
  'apps/ai-rust/Dockerfile',
];

for (const file of dockerfiles) validateDockerfile(file);

// Placeholders suffice to render images; real values (CI sets some) win.
const environment = {
  ...process.env,
  BACKEND_EMAIL_FROM: process.env.BACKEND_EMAIL_FROM || 'HireSense <noreply@hiresense.example>',
  BACKEND_EMAIL_WEB_PUBLIC_URL:
    process.env.BACKEND_EMAIL_WEB_PUBLIC_URL || 'https://hiresense.example',
  GF_SECURITY_ADMIN_PASSWORD: process.env.GF_SECURITY_ADMIN_PASSWORD || 'validation-only',
  AI_SERVICE_API_KEY: process.env.AI_SERVICE_API_KEY || 'validation-only',
};
const compose = renderCompose(['prod'], environment);

for (const serviceName of ['postgres', 'valkey']) {
  const image = compose.services?.[serviceName]?.image;
  if (typeof image !== 'string' || !DIGEST_PATTERN.test(image)) {
    throw new Error(`${serviceName} production image must be pinned by sha256 digest`);
  }
}

const observability = renderCompose(['prod', 'observability'], environment);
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
