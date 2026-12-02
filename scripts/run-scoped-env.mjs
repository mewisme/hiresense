import spawn from 'cross-spawn';
import { loadScopedEnvironment } from './scoped-env.mjs';

const [scope, ...input] = process.argv.slice(2);
let envFile;
let configFile;
let production = false;
while (input.length > 0 && input[0] !== '--') {
  const option = input.shift();
  if (option === '--production') {
    production = true;
  } else if (option === '--env-file') {
    envFile = input.shift();
    if (!envFile || envFile.startsWith('--')) {
      throw new Error('--env-file requires a path');
    }
  } else if (option === '--config') {
    configFile = input.shift();
    if (!configFile || configFile.startsWith('--')) {
      throw new Error('--config requires a path');
    }
  } else {
    throw new Error(`Unknown launcher option: ${option}`);
  }
}
if (input.shift() !== '--' || input.length === 0) {
  throw new Error(
    'Usage: run-scoped-env.mjs <scope> [--production] [--env-file path] [--config path] -- <command> [args]',
  );
}

const environment = loadScopedEnvironment(scope, { envFile, configFile });
if (production) environment.NODE_ENV = 'production';
// The API treats every mode except development/test as production-like, so local
// API and worker runs must say so explicitly.
else if (['api', 'worker'].includes(scope)) environment.NODE_ENV ??= 'development';
let [command, ...args] = input;
if (command === 'node') command = process.execPath;
const child = spawn(command, args, { env: environment, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('error', (error) => {
  console.error(`Unable to launch ${scope}: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
