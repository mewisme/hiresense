import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Failure-path tests for tools/ops/restore-postgres.sh. Every database/Docker/pnpm
// command is a controlled fake placed on a minimal PATH, so nothing real is dropped,
// restored, or migrated, and host clients (psql, docker, ...) can never leak in.

const repositoryRoot = fileURLToPath(new URL('..', import.meta.url));
const scriptPath = join(repositoryRoot, 'tools', 'ops', 'restore-postgres.sh').replaceAll(
  '\\',
  '/',
);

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

const bash = findBash();

function shell(command) {
  const result = spawnSync(bash, ['-c', command], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

const posix = (path) => shell(`cd "${path.replaceAll('\\', '/')}" && pwd`);
const bashPosix = shell('command -v bash');
const repoPosix = posix(repositoryRoot);

const BASE_TOOLS = ['dirname', 'basename', 'awk', 'tr', 'sha256sum'];
const FAKE_TOOLS = ['psql', 'pg_restore', 'dropdb', 'createdb', 'docker', 'pnpm'];

const FAKE_TEMPLATE = `#!${bashPosix}
name="$(basename "$0")"
printf '%s %s\\n' "$name" "$*" >> "$FAKE_LOG"
if [[ -n "\${DATABASE_URL:-}" ]]; then printf 'ENV DATABASE_URL=%s\\n' "$DATABASE_URL" >> "$FAKE_LOG"; fi
for rule in $FAKE_FAIL; do
  if [[ "\${rule%%:*}" == "$name" && "$name $*" == *"\${rule#*:}"* ]]; then
    echo "fake $name failure" >&2
    exit 1
  fi
done
case "$name $*" in
  *information_schema*) echo "\${FAKE_TABLE_COUNT:-5}" ;;
  *_prisma_migrations*) echo "\${FAKE_MIGRATION_COUNT:-3}" ;;
  *"printenv POSTGRES_PASSWORD"*) echo "container-password" ;;
esac
exit 0
`;

function createSandbox({ withFakes = FAKE_TOOLS } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'restore-postgres-test-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const tool of BASE_TOOLS) {
    const target = shell(`command -v ${tool}`);
    writeFileSync(join(bin, tool), `#!${bashPosix}\nexec "${target}" "$@"\n`);
    chmodSync(join(bin, tool), 0o755);
  }
  for (const tool of withFakes) {
    writeFileSync(join(bin, tool), FAKE_TEMPLATE);
    chmodSync(join(bin, tool), 0o755);
  }
  const dump = join(root, 'hiresense-test.dump').replaceAll('\\', '/');
  writeFileSync(dump, 'not-a-real-dump');
  const log = join(root, 'calls.log').replaceAll('\\', '/');
  writeFileSync(log, '');
  return {
    root,
    dump,
    log,
    bin: posix(bin),
    calls: () => readFileSync(log, 'utf8'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function run(sandbox, env = {}, args = [sandbox.dump]) {
  const result = spawnSync(bash, [scriptPath, ...args], {
    encoding: 'utf8',
    env: {
      PATH: sandbox.bin,
      FAKE_LOG: sandbox.log,
      FAKE_FAIL: '',
      OPS_BACKUP_RESTORE_CONFIRM: 'YES',
      ...(process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
      ...env,
    },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const externalEnv = {
  OPS_BACKUP_SOURCE: 'external',
  PGHOST: 'db.example',
  PGPORT: '5433',
  PGUSER: 'restore_user',
  PGDATABASE: 'scratch_db',
  PGPASSWORD: 'p@ss/w:rd',
};
const localEnv = {
  OPS_BACKUP_SOURCE: 'local',
  INFRA_POSTGRES_USER: 'postgres',
  INFRA_POSTGRES_DB: 'scratch_db',
  INFRA_POSTGRES_PASSWORD: 'local-pass',
};

function withSandbox(options, body) {
  const sandbox = createSandbox(options);
  try {
    return body(sandbox);
  } finally {
    sandbox.cleanup();
  }
}

const skip = bash ? false : 'no usable bash found';

function assertNoSuccess(result) {
  assert.doesNotMatch(result.stdout, /Restore completed successfully/);
}

test('refuses to run without explicit confirmation', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const result = run(sandbox, { ...externalEnv, OPS_BACKUP_RESTORE_CONFIRM: 'yes' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /OPS_BACKUP_RESTORE_CONFIRM/);
    assert.equal(sandbox.calls(), '');
    assertNoSuccess(result);
  }),
);

test(
  'rejects an invalid OPS_BACKUP_SOURCE and a missing dump before any command runs',
  { skip },
  () =>
    withSandbox({}, (sandbox) => {
      const invalid = run(sandbox, { ...externalEnv, OPS_BACKUP_SOURCE: 'cloud' });
      assert.equal(invalid.status, 2);
      const missing = run(sandbox, externalEnv, [`${sandbox.dump}.absent`]);
      assert.equal(missing.status, 1);
      assert.match(missing.stderr, /does not exist/);
      assert.equal(sandbox.calls(), '');
    }),
);

test('external mode with missing host clients fails without falling back to Docker', { skip }, () =>
  withSandbox({ withFakes: ['docker', 'pnpm'] }, (sandbox) => {
    const result = run(sandbox, externalEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /required command 'psql'/);
    assert.equal(sandbox.calls(), '');
    assertNoSuccess(result);
  }),
);

test('external mode requires an explicit target', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const result = run(sandbox, { OPS_BACKUP_SOURCE: 'external' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PGHOST, PGPORT, PGUSER, and PGDATABASE are required/);
    assert.equal(sandbox.calls(), '');
  }),
);

test('local mode without Docker fails before any destructive work', { skip }, () =>
  withSandbox({ withFakes: ['psql', 'pg_restore'] }, (sandbox) => {
    const result = run(sandbox, localEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /required command 'docker'/);
    assert.equal(sandbox.calls(), '');
  }),
);

test('a checksum mismatch aborts before dropping the database', { skip }, () =>
  withSandbox({}, (sandbox) => {
    writeFileSync(
      sandbox.dump.replace(/\.dump$/, '.sha256'),
      `${'0'.repeat(64)}  hiresense-test.dump\n`,
    );
    const result = run(sandbox, externalEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum mismatch/);
    assert.doesNotMatch(sandbox.calls(), /dropdb/);
    assertNoSuccess(result);
  }),
);

test('a corrupt dump aborts before dropping the database', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const result = run(sandbox, { ...externalEnv, FAKE_FAIL: 'pg_restore:--list' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not a readable pg_restore archive/);
    assert.doesNotMatch(sandbox.calls(), /dropdb|createdb/);
    assertNoSuccess(result);
  }),
);

test('a non-zero pg_restore fails the restore and reports no success', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const result = run(sandbox, { ...externalEnv, FAKE_FAIL: 'pg_restore:--exit-on-error' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /RESTORE FAILED/);
    assert.doesNotMatch(sandbox.calls(), /pnpm/);
    assertNoSuccess(result);
  }),
);

test('a failing count query fails the restore and reports no success', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const result = run(sandbox, { ...externalEnv, FAKE_FAIL: 'psql:information_schema' });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(sandbox.calls(), /pnpm/);
    assertNoSuccess(result);
  }),
);

test('zero restored tables or migrations is a failure', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const noTables = run(sandbox, { ...externalEnv, FAKE_TABLE_COUNT: '0' });
    assert.notEqual(noTables.status, 0);
    assert.match(noTables.stderr, /no public tables/);
    const noMigrations = run(sandbox, { ...externalEnv, FAKE_MIGRATION_COUNT: '0' });
    assert.notEqual(noMigrations.status, 0);
    assert.match(noMigrations.stderr, /no completed migrations/);
    assert.doesNotMatch(sandbox.calls(), /pnpm/);
    assertNoSuccess(noTables);
    assertNoSuccess(noMigrations);
  }),
);

test('a failed migration deploy fails the restore and reports no success', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const result = run(sandbox, { ...externalEnv, FAKE_FAIL: 'pnpm:migrate' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /RESTORE FAILED/);
    assertNoSuccess(result);
  }),
);

test(
  'external success restores into the explicit target and migrates that exact target',
  { skip },
  () =>
    withSandbox({}, (sandbox) => {
      const result = run(sandbox, externalEnv);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Restore completed successfully/);
      const calls = sandbox.calls();
      assert.match(
        calls,
        /^dropdb -h db\.example -p 5433 -U restore_user --if-exists scratch_db$/m,
      );
      assert.match(calls, /^createdb -h db\.example -p 5433 -U restore_user scratch_db$/m);
      assert.match(
        calls,
        /pg_restore -h db\.example -p 5433 -U restore_user -d scratch_db --exit-on-error --no-owner --no-privileges /,
      );
      assert.match(
        calls,
        new RegExp(`^pnpm --dir ${repoPosix}/apps/api exec prisma migrate deploy$`, 'm'),
      );
      assert.match(
        calls,
        /^ENV DATABASE_URL=postgresql:\/\/restore_user:p%40ss%2Fw%3Ard@db\.example:5433\/scratch_db\?schema=public$/m,
      );
      assert.doesNotMatch(calls, /^docker /m);
      assert.doesNotMatch(calls, /\|\| true/);
    }),
);

test(
  'local success restores through Compose and migrates through the migrate service',
  { skip },
  () =>
    withSandbox({}, (sandbox) => {
      const result = run(sandbox, localEnv);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Restore completed successfully/);
      const calls = sandbox.calls();
      assert.match(calls, /exec -T postgres dropdb -U postgres --if-exists scratch_db/);
      assert.match(calls, /exec -T postgres createdb -U postgres scratch_db/);
      assert.match(
        calls,
        /exec -T postgres pg_restore -U postgres -d scratch_db --exit-on-error --no-owner --no-privileges/,
      );
      assert.match(calls, /run --rm --no-deps -e DATABASE_URL migrate/);
      assert.match(
        calls,
        /^ENV DATABASE_URL=postgresql:\/\/postgres:local-pass@postgres:5432\/scratch_db\?schema=public$/m,
      );
      assert.doesNotMatch(calls, /^pnpm /m);
    }),
);

test('local mode never invents a fallback database password', { skip }, () =>
  withSandbox({}, (sandbox) => {
    const { INFRA_POSTGRES_PASSWORD: _unused, ...envWithoutPassword } = localEnv;
    const result = run(sandbox, envWithoutPassword);
    assert.equal(result.status, 0, result.stderr);
    const calls = sandbox.calls();
    assert.match(calls, /printenv POSTGRES_PASSWORD/);
    assert.match(
      calls,
      /ENV DATABASE_URL=postgresql:\/\/postgres:container-password@postgres:5432\//,
    );
    assert.doesNotMatch(calls, /:postgres@postgres/);
  }),
);
