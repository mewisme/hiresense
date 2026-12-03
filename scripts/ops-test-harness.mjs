import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared harness for the tools/ops shell tests. Every database/Docker/pnpm command is a
// controlled fake on a minimal PATH, so nothing real is dumped, restored, migrated or dropped,
// and host clients (psql, docker, ...) can never leak in.

export const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));

function findBash() {
  const candidates =
    process.platform === 'win32'
      ? [
          join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
          join(process.env.ProgramW6432 ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
          join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Git', 'bin', 'bash.exe'),
        ].filter((candidate) => existsSync(candidate))
      : ['bash'];
  return candidates[0];
}

export const bash = findBash();
export const skip = bash ? false : 'no usable bash found';

export function shell(command) {
  const result = spawnSync(bash, ['-c', command], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

export const posix = (path) => shell(`cd "${path.replaceAll('\\', '/')}" && pwd -P`);
const bashPosix = shell('command -v bash');
export const repoPosix = posix(repositoryRoot);
// Compose runs behind the node launcher, so docker sees the native (drive-letter) form on Windows.
export const repoNative = repositoryRoot.replaceAll('\\', '/').replace(/\/$/, '');

export const scriptPath = (name) =>
  join(repositoryRoot, 'tools', 'ops', name).replaceAll('\\', '/');

const BASE_TOOLS = ['dirname', 'basename', 'awk', 'tr', 'date', 'mkdir', 'mv', 'rm', 'cat', 'node'];

const FAKE_TEMPLATE = `#!${bashPosix}
# The scoped launcher forwards only COMPOSE_* to docker, so run() mirrors every FAKE_* setting as COMPOSE_FAKE_*.
for var in $(compgen -e COMPOSE_FAKE_); do export "\${var#COMPOSE_}=\${!var}"; done
name="$(basename "$0")"
printf '%s %s\\n' "$name" "$*" >> "$FAKE_LOG"
if [[ -n "\${DATABASE_URL:-}" ]]; then printf 'ENV DATABASE_URL=%s\\n' "$DATABASE_URL" >> "$FAKE_LOG"; fi
if [[ "$name" == pg_dump || "$name" == docker ]]; then printf 'UMASK %s\\n' "$(umask)" >> "$FAKE_LOG"; fi
for rule in $FAKE_FAIL; do
  if [[ "\${rule%%:*}" == "$name" && "$name $*" == *"\${rule#*:}"* ]]; then
    echo "fake $name failure" >&2
    exit 1
  fi
done
emit() { if [[ -z "\${FAKE_EMPTY:-}" ]]; then printf '%s\\n' "$1"; fi; }
case "$name $*" in
  *information_schema*) echo "\${FAKE_TABLE_COUNT:-5}" ;;
  *_prisma_migrations*) echo "\${FAKE_MIGRATION_COUNT:-3}" ;;
  *"printenv POSTGRES_USER"*) echo "\${FAKE_PG_USER:-postgres}" ;;
  *"printenv POSTGRES_DB"*) echo "\${FAKE_PG_DB:-source_db}" ;;
  "docker "*pg_dump*-Fc*) emit "DUMPDATA" ;;
  "docker "*pg_dump*--schema-only*) emit "SCHEMADATA" ;;
esac
if [[ "$name" == pg_dump ]]; then
  out=""; prev=""
  for arg in "$@"; do
    if [[ "$prev" == "-f" ]]; then out="$arg"; fi
    prev="$arg"
  done
  if [[ -n "$out" ]]; then
    case "$*" in
      *-Fc*) emit "DUMPDATA" > "$out" ;;
      *) emit "SCHEMADATA" > "$out" ;;
    esac
  fi
fi
exit 0
`;

const sha256 = (content) => createHash('sha256').update(content).digest('hex');

export function createSandbox({ withFakes, withoutBase = [], withSha = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ops-test-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const baseTools = [...BASE_TOOLS, ...(withSha ? ['sha256sum'] : [])].filter(
    (tool) => !withoutBase.includes(tool),
  );
  for (const tool of baseTools) {
    const target = shell(`command -v ${tool}`);
    writeFileSync(join(bin, tool), `#!${bashPosix}\nexec "${target}" "$@"\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  for (const tool of withFakes ?? []) {
    writeFileSync(join(bin, tool), FAKE_TEMPLATE);
    chmodSync(join(bin, tool), 0o755);
  }
  const dumpContent = 'not-a-real-dump';
  const dump = join(root, 'hiresense-test.dump').replaceAll('\\', '/');
  writeFileSync(dump, dumpContent);
  const sidecar = join(root, 'hiresense-test.sha256').replaceAll('\\', '/');
  writeFileSync(sidecar, `${sha256(dumpContent)}  hiresense-test.dump\n`);
  const log = join(root, 'calls.log').replaceAll('\\', '/');
  writeFileSync(log, '');
  const composeConfig = join(root, 'compose.yml').replaceAll('\\', '/');
  writeFileSync(composeConfig, 'infra:\n  postgres:\n    password: unused\n');
  const backupDir = join(root, 'backups').replaceAll('\\', '/');
  return {
    root,
    dump,
    sidecar,
    log,
    composeConfig,
    backupDir,
    bin: posix(bin),
    calls: () => readFileSync(log, 'utf8'),
    backupFiles: () => (existsSync(backupDir) ? readdirSync(backupDir).sort() : []),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export function run(script, sandbox, env = {}, args = []) {
  const base = { FAKE_LOG: sandbox.log, FAKE_FAIL: '', ...env };
  const mirrored = Object.fromEntries(
    Object.entries(base)
      .filter(([name]) => name.startsWith('FAKE_'))
      .map(([name, value]) => [`COMPOSE_${name}`, value]),
  );
  const result = spawnSync(bash, [scriptPath(script), ...args], {
    encoding: 'utf8',
    env: {
      PATH: sandbox.bin,
      ...(process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
      ...base,
      ...mirrored,
    },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function withSandbox(options, body) {
  const sandbox = createSandbox(options);
  try {
    return body(sandbox);
  } finally {
    sandbox.cleanup();
  }
}
