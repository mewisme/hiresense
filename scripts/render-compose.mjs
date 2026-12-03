import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildScopedEnvironment,
  serviceEnvironmentDirectoryVariable,
  writeServiceEnvFiles,
} from './scoped-env.mjs';

/** The tracked template; compose.yml is each machine's local, gitignored copy. */
export const composeFile = 'compose.example.yml';

/**
 * `docker compose config` of the template exactly as the launcher would run it: Compose sees only
 * the compose-scope part of `env` and each service env file is written from it.
 */
export function renderCompose(profiles = ['prod'], env = process.env) {
  const directory = mkdtempSync(join(tmpdir(), 'hiresense-compose-'));
  try {
    const composeEnvironment = buildScopedEnvironment('compose', env);
    writeServiceEnvFiles(directory, composeEnvironment);
    composeEnvironment[serviceEnvironmentDirectoryVariable] = directory.replaceAll('\\', '/');
    return JSON.parse(
      execFileSync(
        'docker',
        [
          'compose',
          '-f',
          composeFile,
          ...profiles.flatMap((profile) => ['--profile', profile]),
          'config',
          '--format',
          'json',
        ],
        {
          cwd: process.cwd(),
          encoding: 'utf8',
          env: composeEnvironment,
          // Expected-failure renders (required variables) must not spray Compose errors on stderr.
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      ),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
