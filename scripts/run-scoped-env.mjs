import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import spawn from 'cross-spawn';
import {
  loadScopedEnvironment,
  serviceEnvironmentDirectoryVariable,
  writeServiceEnvFiles,
} from './scoped-env.mjs';

const [scope, ...input] = process.argv.slice(2);
let configFile;
let production = false;
while (input.length > 0 && input[0] !== '--') {
  const option = input.shift();
  if (option === '--production') {
    production = true;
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
    'Usage: run-scoped-env.mjs <scope> [--production] [--config path] -- <command> [args]',
  );
}

const environment = loadScopedEnvironment(scope, { configFile });
if (production) environment.NODE_ENV = 'production';
// The API treats every mode except development/test as production-like, so local
// API and worker runs must say so explicitly.
else if (['api', 'worker'].includes(scope)) environment.NODE_ENV ??= 'development';
let [command, ...args] = input;
if (command === 'node') command = process.execPath;
// Compose reads each service's variables from a temporary env file instead of one line per setting.
let serviceEnvironmentDirectory;
if (scope === 'compose') {
  serviceEnvironmentDirectory = mkdtempSync(join(tmpdir(), 'hiresense-compose-'));
  writeServiceEnvFiles(serviceEnvironmentDirectory, environment);
  environment[serviceEnvironmentDirectoryVariable] = serviceEnvironmentDirectory.replaceAll(
    '\\',
    '/',
  );
}
const child = spawn(command, args, { env: environment, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
const cleanup = () => {
  if (serviceEnvironmentDirectory)
    rmSync(serviceEnvironmentDirectory, { recursive: true, force: true });
};
child.on('error', (error) => {
  cleanup();
  console.error(`Unable to launch ${scope}: ${error.message}`);
  process.exitCode = 1;
});
child.on('exit', (code, signal) => {
  cleanup();
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
