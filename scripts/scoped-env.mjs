import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { configToEnvironment } from './config-schema.mjs';

export const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));

const systemNames = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'OS',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'USERNAME',
  'USERDOMAIN',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'COMMONPROGRAMFILES(X86)',
  'COMMONPROGRAMW6432',
  'PROGRAMW6432',
  'TEMP',
  'TMP',
  'TMPDIR',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  'PROCESSOR_IDENTIFIER',
  'PROCESSOR_LEVEL',
  'PROCESSOR_REVISION',
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TERM',
  'COLORTERM',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'COLUMNS',
  'LINES',
  'FORCE_COLOR',
  'NO_COLOR',
  'CI',
  'GITHUB_ACTIONS',
  'PNPM_HOME',
  'COREPACK_HOME',
  'COREPACK_ENABLE_DOWNLOAD_PROMPT',
  'NPM_EXECPATH',
  'NPM_NODE_EXECPATH',
  'NPM_CONFIG_USER_AGENT',
  'NPM_CONFIG_REGISTRY',
  'NPM_CONFIG_CACHE',
  'NPM_CONFIG_USERCONFIG',
  'NPM_CONFIG_LOCAL_PREFIX',
  'NODE_OPTIONS',
  'NODE_EXTRA_CA_CERTS',
  'NODE_USE_SYSTEM_CA',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
]);

const scopePrefixes = {
  api: ['API_', 'BACKEND_'],
  worker: ['WORKER_', 'BACKEND_'],
  ai: [
    'AI_',
    'HF_',
    'HUGGINGFACE_',
    'HUGGING_FACE_',
    'CUDA_',
    'NVIDIA_',
    'TORCH_',
    'PYTORCH_',
    'TRANSFORMERS_',
    'UV_',
    'PYTHON',
  ],
  web: ['WEB_', 'NEXT_PUBLIC_', 'VERCEL_'],
  database: ['BACKEND_DATABASE_'],
  ops: ['OPS_', 'BACKEND_', 'INFRA_POSTGRES_', 'PG', 'DOCKER_'],
  compose: [
    'INFRA_',
    'API_',
    'WORKER_',
    'AI_',
    'WEB_',
    'BACKEND_',
    'NEXT_PUBLIC_',
    'COMPOSE_',
    'DOCKER_',
    'GF_',
  ],
};

const scopeNames = {
  api: ['DATABASE_URL', 'AI_SERVICE_API_KEY', 'NODE_ENV', 'PORT', 'JEST_WORKER_ID'],
  worker: ['DATABASE_URL', 'AI_SERVICE_API_KEY', 'NODE_ENV', 'JEST_WORKER_ID'],
  // Shared, non-secret HTTP dev-endpoint policy; other API_* settings stay API-only.
  ai: ['NODE_ENV', 'VIRTUAL_ENV', 'TOKENIZERS_PARALLELISM', 'API_DISABLE_DEV_ENDPOINTS'],
  web: ['NODE_ENV', 'PORT', 'HOSTNAME', 'VERCEL', 'NEXT_RUNTIME', 'NEXT_TELEMETRY_DISABLED'],
  database: ['DATABASE_URL', 'NODE_ENV'],
  ops: ['DATABASE_URL', 'AI_SERVICE_API_KEY', 'NODE_ENV'],
  compose: ['DATABASE_URL', 'NODE_ENV', 'HF_HOME', 'HUGGINGFACE_HUB_CACHE'],
};

/** Select both inherited and file settings; unrelated secrets never reach the child. */
export function buildScopedEnvironment(scope, inherited = process.env, local = {}) {
  if (!Object.hasOwn(scopePrefixes, scope)) {
    throw new Error(`Unknown ENV scope: ${scope}`);
  }
  const names = new Set(scopeNames[scope]);
  const prefixes = scopePrefixes[scope];
  const selected = {};
  for (const [name, value] of Object.entries({ ...inherited, ...local })) {
    if (value === undefined) continue;
    if (
      scope === 'ops' &&
      /^(BACKEND_EMAIL_|BACKEND_PUSH_|BACKEND_SYSTEMONE_|BACKEND_AI_(LLM_|OCR_|EMBEDDING_)?API_KEY$)/.test(
        name,
      )
    )
      continue;
    if (
      systemNames.has(name.toUpperCase()) ||
      names.has(name) ||
      prefixes.some((prefix) => name.startsWith(prefix))
    ) {
      selected[name] = value;
    }
  }
  return selected;
}

function readOptional(path, explicit) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (explicit || error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

/**
 * `config.yml` (camelCase, nested; see config-schema.mjs) is the only configuration file; no
 * `.env` is ever read. It overrides inherited process settings per variable, so deployments
 * without a file (CI, containers whose Compose `environment` already carries the values) keep
 * working from injected settings alone.
 */
export function loadScopedEnvironment(
  scope,
  { inherited = process.env, configFile, root = repositoryRoot } = {},
) {
  const configText = readOptional(
    resolve(root, configFile ?? 'config.yml'),
    configFile !== undefined,
  );
  const local =
    configText === undefined
      ? {}
      : configToEnvironment(parseYaml(configText, { schema: 'core' }) ?? {});
  return buildScopedEnvironment(scope, inherited, local);
}

// Compose services read one env file each (compose.example.yml `env_file`), so a new setting needs
// no line in the Compose file. Each file holds only what that service may read.
const serviceEnvironments = {
  api: { prefixes: ['API_', 'BACKEND_'], names: ['AI_SERVICE_API_KEY'] },
  worker: { prefixes: ['WORKER_', 'BACKEND_'], names: ['AI_SERVICE_API_KEY'] },
  ai: { prefixes: ['AI_'], names: [] },
};

export const serviceEnvironmentDirectoryVariable = 'HIRESENSE_SERVICE_ENV_DIR';

/** Split the compose-scope environment into the per-service variable sets. */
export function buildServiceEnvironments(composeEnvironment) {
  return Object.fromEntries(
    Object.entries(serviceEnvironments).map(([service, { prefixes, names }]) => [
      service,
      Object.fromEntries(
        Object.entries(composeEnvironment).filter(
          ([name]) => names.includes(name) || prefixes.some((prefix) => name.startsWith(prefix)),
        ),
      ),
    ]),
  );
}

// Double quotes keep every value literal for Compose: no interpolation, comment or newline surprises.
const quoteEnvValue = (value) =>
  `"${value
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('$', '\\$')
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')}"`;

/** Write `<service>.env` files (owner-only) into `directory`. */
export function writeServiceEnvFiles(directory, composeEnvironment) {
  for (const [service, variables] of Object.entries(buildServiceEnvironments(composeEnvironment))) {
    const lines = Object.entries(variables).map(
      ([name, value]) => `${name}=${quoteEnvValue(value)}`,
    );
    writeFileSync(join(directory, `${service}.env`), `${lines.join('\n')}\n`, { mode: 0o600 });
  }
}
