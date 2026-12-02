import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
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
 * A present root file is authoritative; file-free deployments use injected settings.
 * `.env` is the fallback and `config.yml` (camelCase, nested; see config-schema.mjs) overrides it
 * per variable.
 */
export function loadScopedEnvironment(
  scope,
  { inherited = process.env, envFile, configFile, root = repositoryRoot } = {},
) {
  const envText = readOptional(resolve(root, envFile ?? '.env'), envFile !== undefined);
  const configText = readOptional(
    resolve(root, configFile ?? 'config.yml'),
    configFile !== undefined,
  );
  const local = {
    ...(envText === undefined ? {} : parseEnv(envText)),
    ...(configText === undefined
      ? {}
      : configToEnvironment(parseYaml(configText, { schema: 'core' }) ?? {})),
  };
  return buildScopedEnvironment(scope, inherited, local);
}
