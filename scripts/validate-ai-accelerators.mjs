import { execFileSync } from 'node:child_process';

function exportedRequirements(extra) {
  return execFileSync(
    'uv',
    [
      'export',
      '--project',
      'apps/ai',
      '--extra',
      extra,
      '--no-dev',
      '--format',
      'requirements-txt',
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
}

const cpu = exportedRequirements('cpu');
const cuda = exportedRequirements('cuda');

if (!/^torch==2\.13\.0\+cpu\b/m.test(cpu))
  throw new Error('CPU AI dependency set must resolve torch 2.13.0+cpu');
if (/^nvidia-/m.test(cpu))
  throw new Error('CPU AI dependency set must not include NVIDIA runtime packages');
if (!/^torch==2\.13\.0\+cu132\b/m.test(cuda))
  throw new Error('CUDA AI dependency set must resolve torch 2.13.0+cu132');
if (!/^nvidia-cuda-runtime==13\.2\./m.test(cuda))
  throw new Error('CUDA AI dependency set must include the CUDA 13.2 runtime');

console.log('AI CPU/CUDA dependency variants are locked and isolated correctly.');
