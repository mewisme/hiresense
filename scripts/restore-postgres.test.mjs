import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import test from 'node:test';

import { repoPosix, run, skip, withSandbox } from './ops-test-harness.mjs';

// Failure-path and contract tests for tools/ops/restore-postgres.sh. Every database/Docker/pnpm
// command is a controlled fake on a minimal PATH (see ops-test-harness.mjs). The script must
// never drop or rename a database: it only creates a new staging database.

const FAKES = ['psql', 'pg_restore', 'createdb', 'docker', 'pnpm'];
const TARGET = 'hiresense_restore_20261127';

const restore = (sandbox, env) =>
  run(
    'restore-postgres.sh',
    sandbox,
    { OPS_BACKUP_RESTORE_CONFIRM: 'YES', OPS_RESTORE_DATABASE: TARGET, ...env },
    [sandbox.dump],
  );

const externalEnv = {
  OPS_BACKUP_SOURCE: 'external',
  PGHOST: 'db.example',
  PGPORT: '5433',
  PGUSER: 'restore_user',
  PGDATABASE: 'scratch_db',
  PGPASSWORD: 'p@ss/w:rd',
  PGSSLMODE: 'verify-full',
};
const localEnv = (sandbox, extra = {}) => ({
  OPS_BACKUP_SOURCE: 'local',
  OPS_COMPOSE_ENV_FILE: sandbox.composeEnv,
  ...extra,
});

function assertNoSuccess(result) {
  assert.doesNotMatch(result.stdout, /Restore completed successfully/);
}

function assertNeverDrops(calls) {
  assert.doesNotMatch(calls, /dropdb|DROP DATABASE|ALTER DATABASE|--clean|--create/i);
}

test('refuses to run without explicit confirmation', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, OPS_BACKUP_RESTORE_CONFIRM: 'yes' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /OPS_BACKUP_RESTORE_CONFIRM/);
    assert.equal(sandbox.calls(), '');
    assertNoSuccess(result);
  }),
);

test('rejects an invalid source and a missing dump before any command runs', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const invalid = restore(sandbox, { ...externalEnv, OPS_BACKUP_SOURCE: 'cloud' });
    assert.equal(invalid.status, 2);
    const missing = run(
      'restore-postgres.sh',
      sandbox,
      { OPS_BACKUP_RESTORE_CONFIRM: 'YES', OPS_RESTORE_DATABASE: TARGET, ...externalEnv },
      [`${sandbox.dump}.absent`],
    );
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /does not exist/);
    assert.equal(sandbox.calls(), '');
  }),
);

test('OPS_RESTORE_DATABASE must be a valid new hiresense_restore_ name', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const cases = [
      ['', /OPS_RESTORE_DATABASE is required/],
      ['Hiresense_restore_x', /lowercase letters, digits and underscores/],
      ['hiresense_restore_é', /lowercase letters, digits and underscores/],
      ['hiresense-restore-x', /lowercase letters, digits and underscores/],
      ['production', /must start with 'hiresense_restore_'/],
      ['hiresense_restore_', /must start with 'hiresense_restore_'/],
      [`hiresense_restore_${'a'.repeat(46)}`, /at most 63 bytes/],
    ];
    for (const [name, pattern] of cases) {
      const result = restore(sandbox, { ...externalEnv, OPS_RESTORE_DATABASE: name });
      assert.equal(result.status, 1, name);
      assert.match(result.stderr, pattern, name);
      assert.equal(sandbox.calls(), '', name);
    }
    const accepted = restore(sandbox, {
      ...externalEnv,
      OPS_RESTORE_DATABASE: `hiresense_restore_${'a'.repeat(45)}`,
    });
    assert.equal(accepted.status, 0, accepted.stderr);
  }),
);

test('the staging database must differ from the source database', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, PGDATABASE: TARGET });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /must differ from the source database/);
    assert.doesNotMatch(sandbox.calls(), /createdb|pg_restore -h/);
    assertNoSuccess(result);
  }),
);

test('external mode with missing host clients fails without falling back to Docker', { skip }, () =>
  withSandbox({ withFakes: ['docker', 'pnpm'] }, (sandbox) => {
    const result = restore(sandbox, externalEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /required command 'psql'/);
    assert.equal(sandbox.calls(), '');
    assertNoSuccess(result);
  }),
);

test('external mode requires an explicit target', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { OPS_BACKUP_SOURCE: 'external' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PGHOST, PGPORT, PGUSER, and PGDATABASE are required/);
    assert.equal(sandbox.calls(), '');
  }),
);

test('local mode needs Docker and the explicit Compose env file', { skip }, () => {
  withSandbox({ withFakes: ['psql', 'pg_restore'] }, (sandbox) => {
    const result = restore(sandbox, localEnv(sandbox));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /required command 'docker'/);
    assert.equal(sandbox.calls(), '');
  });
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, localEnv(sandbox, { OPS_COMPOSE_ENV_FILE: '' }));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /OPS_COMPOSE_ENV_FILE is required/);
    assert.equal(sandbox.calls(), '');
  });
});

test('a missing checksum sidecar aborts before creating anything', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    rmSync(sandbox.sidecar);
    const result = restore(sandbox, externalEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum sidecar .* is required but missing/);
    assert.equal(sandbox.calls(), '');
    assertNoSuccess(result);
  }),
);

test('a checksum mismatch aborts before creating anything', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    writeFileSync(sandbox.sidecar, `${'0'.repeat(64)}  hiresense-test.dump\n`);
    const result = restore(sandbox, externalEnv);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /checksum mismatch/);
    assert.doesNotMatch(sandbox.calls(), /createdb/);
    assertNoSuccess(result);
  }),
);

test('a corrupt dump aborts before creating anything', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, FAKE_FAIL: 'pg_restore:--list' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not a readable pg_restore archive/);
    assert.doesNotMatch(sandbox.calls(), /createdb/);
    assertNoSuccess(result);
  }),
);

test('createdb failing (database exists) never reuses or drops it', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, FAKE_FAIL: 'createdb:' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /could not create staging database/);
    const calls = sandbox.calls();
    assert.doesNotMatch(calls, /pg_restore -h/);
    assertNeverDrops(calls);
    assertNoSuccess(result);
  }),
);

test('a non-zero pg_restore marks the staging database unusable and stops', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, FAKE_FAIL: 'pg_restore:--exit-on-error' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /staging database '.*' is NOT usable/);
    assert.match(result.stderr, /choose a new OPS_RESTORE_DATABASE name/);
    const calls = sandbox.calls();
    assert.doesNotMatch(calls, /pnpm/);
    assertNeverDrops(calls);
    assertNoSuccess(result);
  }),
);

test('a failing count query fails the restore and reports no success', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, FAKE_FAIL: 'psql:information_schema' });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(sandbox.calls(), /pnpm/);
    assertNoSuccess(result);
  }),
);

test('zero restored tables or migrations is a failure', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const noTables = restore(sandbox, { ...externalEnv, FAKE_TABLE_COUNT: '0' });
    assert.notEqual(noTables.status, 0);
    assert.match(noTables.stderr, /no public tables/);
    const noMigrations = restore(sandbox, {
      ...externalEnv,
      OPS_RESTORE_DATABASE: `${TARGET}_b`,
      FAKE_MIGRATION_COUNT: '0',
    });
    assert.notEqual(noMigrations.status, 0);
    assert.match(noMigrations.stderr, /no completed migrations/);
    assert.doesNotMatch(sandbox.calls(), /pnpm/);
    assertNoSuccess(noTables);
    assertNoSuccess(noMigrations);
  }),
);

test('a failed staging migration leaves the source database untouched', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, FAKE_FAIL: 'pnpm:migrate' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /staging database '.*' is NOT usable/);
    const calls = sandbox.calls();
    assert.doesNotMatch(calls, /auth_sessions/, 'revoke must not run after a failed migration');
    assert.doesNotMatch(calls, /(createdb|pg_restore|psql).*\bscratch_db\b/);
    assertNeverDrops(calls);
    assertNoSuccess(result);
  }),
);

test('a failed session revoke fails the restore', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, { ...externalEnv, FAKE_FAIL: 'psql:auth_sessions' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /NOT usable/);
    assertNoSuccess(result);
  }),
);

test(
  'external success restores, migrates and revokes sessions on the new database only',
  { skip },
  () =>
    withSandbox({ withFakes: FAKES }, (sandbox) => {
      const result = restore(sandbox, externalEnv);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Restore completed successfully/);
      assert.match(result.stdout, /scratch_db' was not modified/);
      const calls = sandbox.calls();
      assertNeverDrops(calls);
      assert.match(
        calls,
        new RegExp(`^createdb -h db\\.example -p 5433 -U restore_user ${TARGET}$`, 'm'),
      );
      assert.match(
        calls,
        new RegExp(
          `pg_restore -h db\\.example -p 5433 -U restore_user -d ${TARGET} --exit-on-error --no-owner --no-privileges `,
        ),
      );
      assert.match(
        calls,
        new RegExp(
          `^psql -h db\\.example -p 5433 -U restore_user -d ${TARGET} .*information_schema`,
          'm',
        ),
      );
      assert.match(
        calls,
        new RegExp(`^pnpm --dir ${repoPosix}/apps/api exec prisma migrate deploy$`, 'm'),
      );
      assert.match(
        calls,
        new RegExp(
          `^ENV DATABASE_URL=postgresql://restore_user:p%40ss%2Fw%3Ard@db\\.example:5433/${TARGET}\\?schema=public&sslmode=verify-full$`,
          'm',
        ),
      );
      const revoke = calls.indexOf('UPDATE public.auth_sessions SET revoked_at');
      assert.ok(revoke > calls.indexOf('prisma migrate deploy'), 'revoke runs after the migration');
      assert.match(calls, /UPDATE public\.web_push_subscriptions SET revoked_at/);
      assert.match(
        calls,
        /UPDATE public\.notification_deliveries SET status = 'SKIPPED' WHERE status = 'PENDING'/,
      );
      assert.doesNotMatch(calls, /^docker /m);
      assert.doesNotMatch(calls, /psql .*-d scratch_db/);
    }),
);

test('local success uses the explicit Compose selection and the new database', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(
      sandbox,
      localEnv(sandbox, { OPS_COMPOSE_PROJECT: 'hs-prod', OPS_COMPOSE_GPU: 'true' }),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Restore completed successfully/);
    const selection = `compose -p hs-prod --project-directory ${repoPosix} --env-file \\S+/compose\\.env --profile prod -f ${repoPosix}/compose\\.yaml -f ${repoPosix}/compose\\.gpu\\.yaml`;
    const calls = sandbox.calls();
    assertNeverDrops(calls);
    assert.match(
      calls,
      new RegExp(`^docker ${selection} exec -T postgres createdb -U postgres ${TARGET}$`, 'm'),
    );
    assert.match(
      calls,
      new RegExp(
        `^docker ${selection} exec -T postgres pg_restore -U postgres -d ${TARGET} --exit-on-error --no-owner --no-privileges$`,
        'm',
      ),
    );
    assert.match(
      calls,
      new RegExp(
        `^docker ${selection} exec -T postgres psql -U postgres -d ${TARGET} .*information_schema`,
        'm',
      ),
    );
    assert.match(
      calls,
      new RegExp(
        `^docker ${selection} run --rm --no-deps -e BACKEND_DATABASE_NAME=${TARGET} migrate$`,
        'm',
      ),
    );
    assert.match(
      calls,
      /exec -T postgres psql -U postgres -d hiresense_restore_\d+ .*UPDATE public\.auth_sessions/s,
    );
    assert.doesNotMatch(calls, /^pnpm /m);
    assert.doesNotMatch(calls, /psql .*-d source_db/);
  }),
);

test('local mode never touches the source database name', { skip }, () =>
  withSandbox({ withFakes: FAKES }, (sandbox) => {
    const result = restore(sandbox, localEnv(sandbox, { PGUSER: 'u', PGDATABASE: 'prod_db' }));
    assert.equal(result.status, 0, result.stderr);
    const calls = sandbox.calls();
    assert.doesNotMatch(calls, /-d prod_db/);
    assert.doesNotMatch(calls, /printenv/);
    assert.doesNotMatch(calls, /compose\.gpu\.yaml/);
  }),
);
