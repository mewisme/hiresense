#!/usr/bin/env node
// cargo with the native toolchain environment CUDA builds need:
//  - Windows: loads the MSVC environment (vcvars64.bat via vswhere) when `cl` is not on PATH;
//  - CUDA_COMPUTE_CAP from the first GPU (nvidia-smi) unless already set;
//  - NVCC_APPEND_FLAGS=-Xcompiler /Zc:preprocessor, which CUDA 13's CCCL headers require on MSVC.
// Usage: node scripts/cargo.mjs <cargo arguments>
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const env = { ...process.env };
const wantsCuda = args.some((arg) => arg.includes('cuda'));

if (wantsCuda && !env.CUDA_COMPUTE_CAP) {
  const probe = spawnSync('nvidia-smi', ['--query-gpu=compute_cap', '--format=csv,noheader'], {
    encoding: 'utf8',
  });
  const capability =
    probe.status === 0 ? probe.stdout.split(/\r?\n/)[0]?.trim().replace('.', '') : '';
  if (capability) env.CUDA_COMPUTE_CAP = capability;
}
if (wantsCuda && process.platform === 'win32' && !env.NVCC_APPEND_FLAGS) {
  env.NVCC_APPEND_FLAGS = '-Xcompiler /Zc:preprocessor';
}

const quote = (value) => (/[\s"&|<>^]/.test(value) ? `"${value.replaceAll('"', '\\"')}"` : value);
let result;
if (process.platform === 'win32' && spawnSync('where', ['cl'], { stdio: 'ignore' }).status !== 0) {
  const vswhere = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio',
    'Installer',
    'vswhere.exe',
  );
  const located = existsSync(vswhere)
    ? spawnSync(
        vswhere,
        ['-latest', '-products', '*', '-find', 'VC\\Auxiliary\\Build\\vcvars64.bat'],
        { encoding: 'utf8' },
      )
    : undefined;
  const vcvars = located?.stdout.split(/\r?\n/)[0]?.trim();
  if (!vcvars) {
    console.error(
      'MSVC build tools not found: install the "Desktop development with C++" workload.',
    );
    process.exit(1);
  }
  result = spawnSync(`call "${vcvars}" >nul && cargo ${args.map(quote).join(' ')}`, {
    env,
    stdio: 'inherit',
    shell: true,
  });
} else {
  result = spawnSync('cargo', args, { env, stdio: 'inherit' });
}
process.exit(result.status ?? 1);
