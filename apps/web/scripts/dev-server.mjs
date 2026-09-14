import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nextBin = require.resolve('next/dist/bin/next');
const port = process.env.WEB_PORT ?? process.env.PORT ?? '3000';

if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw new Error(`Invalid WEB_PORT: ${port}`);

const child = spawn(process.execPath, [nextBin, 'dev', '--port', port], {
  stdio: 'inherit',
  env: process.env,
});

for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
