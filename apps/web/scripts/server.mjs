import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mode = process.argv[2];
if (mode !== 'dev' && mode !== 'start') {
  throw new Error('Usage: server.mjs <dev|start>');
}
const port = process.env.WEB_PORT ?? process.env.PORT ?? '3000';

if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw new Error(`Invalid WEB_PORT: ${port}`);

const args = [require.resolve('next/dist/bin/next'), mode, '--port', port];
const environment = mode === 'start' ? { ...process.env, NODE_ENV: 'production' } : process.env;
const child = spawn(process.execPath, args, { stdio: 'inherit', env: environment });

for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    if (!child.killed) child.kill(signal);
  });

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
