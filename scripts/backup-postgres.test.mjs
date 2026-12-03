import assert from 'node:assert/strict';
import test from 'node:test';

import { repoNative, repoPosix, run, shell, skip, withSandbox } from './ops-test-harness.mjs';

const FAKES = ['pg_dump', 'docker'];
const externalEnv = (sandbox, extra = {}) => ({
  OPS_BACKUP_SOURCE: 'external',
  OPS_BACKUP_DIR: sandbox.backupDir,
  PGHOST: 'db.example',
  PGPORT: '5433',
  PGUSER: 'backup_user',
  PGDATABASE: 'scratch_db',
  ...extra,
});
const localEnv = (sandbox, extra = {}) => ({
  OPS_BACKUP_SOURCE: 'local',
  OPS_BACKUP_DIR: sandbox.backupDir,
  OPS_COMPOSE_CONFIG_FILE: sandbox.composeConfig,
  ...extra,
});
const backup = (sandbox, env) => run('backup-postgres.sh', sandbox, env);

function assertNoSuccess(result) {
  assert.doesNotMatch(result.stdout, /Backup completed successfully/);
}

test('OPS_BACKUP_ENABLED=false exits cleanly without running anything', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, { OPS_BACKUP_ENABLED: 'false' });
    assert.equal(result.status, 0);
    assert.equal(sandbox.calls(), '');
    const invalid = backup(sandbox, { OPS_BACKUP_ENABLED: 'maybe' });
    assert.equal(invalid.status, 2);
  }),
);

test('OPS_BACKUP_DIR is required, absolute and outside the checkout', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const missing = backup(sandbox, externalEnv(sandbox, { OPS_BACKUP_DIR: '' }));
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /OPS_BACKUP_DIR is required/);

    const relative = backup(sandbox, externalEnv(sandbox, { OPS_BACKUP_DIR: './backups' }));
    assert.equal(relative.status, 1);
    assert.match(relative.stderr, /must be an absolute path/);

    const inside = `${repoPosix}/backups-inside-test`;
    const insideResult = backup(sandbox, externalEnv(sandbox, { OPS_BACKUP_DIR: inside }));
    assert.equal(insideResult.status, 1);
    assert.match(insideResult.stderr, /outside the repository checkout/);
    assert.equal(shell(`test -e "${inside}" && echo yes || echo no`), 'no');
    assert.equal(sandbox.calls(), '');
    assertNoSuccess(missing);
  }),
);

// Git Bash always appends /usr/bin (which has sha256sum) to PATH, so this can only be
// isolated on POSIX hosts.
test(
  'a missing SHA-256 tool fails before any dump is taken',
  { skip: skip || (process.platform === 'win32' && 'MSYS PATH always exposes sha256sum') },
  () =>
    withSandbox({ withFakes: FAKES, withSha: false }, (sandbox) => {
      const result = backup(sandbox, externalEnv(sandbox));
      assert.equal(result.status, 1);
      assert.match(result.stderr, /sha256sum or shasum is required/);
      assert.equal(sandbox.calls(), '');
      assertNoSuccess(result);
    }),
);

test('external mode requires an explicit target and the host client', { skip }, () => {
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, {
      OPS_BACKUP_SOURCE: 'external',
      OPS_BACKUP_DIR: sandbox.backupDir,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PGHOST, PGPORT, PGUSER, and PGDATABASE are required/);
    assert.equal(sandbox.calls(), '');
  });
  withSandbox({ withFakes: ['docker'] }, (sandbox) => {
    const result = backup(sandbox, externalEnv(sandbox));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /required command 'pg_dump'/);
    assert.equal(sandbox.calls(), '');
  });
});

test('external success publishes dump, schema and checksum with umask 077', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, externalEnv(sandbox));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Backup completed successfully/);

    const files = sandbox.backupFiles();
    assert.equal(files.length, 3, files.join(','));
    assert.ok(files.some((f) => /^hiresense-.*\.dump$/.test(f)));
    assert.ok(files.some((f) => /^hiresense-.*\.schema\.sql$/.test(f)));
    const checksum = files.find((f) => /^hiresense-.*\.sha256$/.test(f));
    assert.ok(checksum);
    assert.ok(!files.some((f) => f.includes('.tmp.')), 'no temporary files may remain');
    assert.equal(
      shell(`cd "${sandbox.backupDir}" && sha256sum -c "${checksum}" | grep -c ': OK'`),
      '2',
    );

    const calls = sandbox.calls();
    assert.match(
      calls,
      /^pg_dump -h db\.example -p 5433 -U backup_user -d scratch_db -Fc -f .+\.dump\.tmp\.\d+$/m,
    );
    assert.match(
      calls,
      /^pg_dump -h db\.example -p 5433 -U backup_user -d scratch_db --schema-only -f /m,
    );
    assert.match(calls, /^UMASK 0?077$/m);
    assert.doesNotMatch(calls, /^docker /m);
  }),
);

test('a failing schema dump publishes nothing and reports no success', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, externalEnv(sandbox, { FAKE_FAIL: 'pg_dump:--schema-only' }));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /BACKUP FAILED/);
    assert.deepEqual(sandbox.backupFiles(), []);
    assertNoSuccess(result);
  }),
);

test('an empty dump publishes nothing', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, externalEnv(sandbox, { FAKE_EMPTY: '1' }));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /empty dump/);
    assert.deepEqual(sandbox.backupFiles(), []);
    assertNoSuccess(result);
  }),
);

test('local mode requires the explicit Compose env file and Docker', { skip }, () => {
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, localEnv(sandbox, { OPS_COMPOSE_CONFIG_FILE: '' }));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /OPS_COMPOSE_CONFIG_FILE is required/);
    const absent = backup(
      sandbox,
      localEnv(sandbox, { OPS_COMPOSE_CONFIG_FILE: `${sandbox.root}/nope.yml` }),
    );
    assert.equal(absent.status, 1);
    assert.match(absent.stderr, /does not exist/);
    const badGpu = backup(sandbox, localEnv(sandbox, { OPS_COMPOSE_GPU: 'yes' }));
    assert.equal(badGpu.status, 2);
    assert.equal(sandbox.calls(), '');
  });
  withSandbox({ withFakes: ['pg_dump'] }, (sandbox) => {
    const result = backup(sandbox, localEnv(sandbox));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /required command 'docker'/);
    assert.equal(sandbox.calls(), '');
  });
});

test('local success dumps through the selected Compose postgres only', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(
      sandbox,
      localEnv(sandbox, { OPS_COMPOSE_PROJECT: 'hs-prod', OPS_COMPOSE_GPU: 'true' }),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Backup completed successfully/);
    const selection = `compose -p hs-prod --project-directory ${repoNative} --profile prod -f ${repoNative}/compose\\.yaml -f ${repoNative}/compose\\.gpu\\.yaml`;
    const calls = sandbox.calls();
    assert.match(
      calls,
      new RegExp(
        `^docker ${selection} exec -T postgres pg_dump -U postgres -d source_db -Fc$`,
        'm',
      ),
    );
    assert.match(
      calls,
      new RegExp(
        `^docker ${selection} exec -T postgres pg_dump -U postgres -d source_db --schema-only$`,
        'm',
      ),
    );
    assert.doesNotMatch(calls, /^pg_dump /m);
    // docker runs behind the node launcher, which does not inherit the shell umask on Windows.
    if (process.platform !== 'win32') assert.match(calls, /^UMASK 0?077$/m);
    assert.equal(sandbox.backupFiles().length, 3);
  }),
);

test('local mode without GPU or project uses only the base file', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = backup(sandbox, localEnv(sandbox, { PGUSER: 'u', PGDATABASE: 'd' }));
    assert.equal(result.status, 0, result.stderr);
    const calls = sandbox.calls();
    assert.doesNotMatch(calls, /compose\.gpu\.yaml| -p /);
    assert.doesNotMatch(calls, /printenv/);
    assert.match(calls, /exec -T postgres pg_dump -U u -d d -Fc/);
  }),
);
