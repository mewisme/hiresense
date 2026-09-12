import { spawnSync } from 'node:child_process';

const compose = ['compose', '--profile', 'dev', 'exec', '-T', 'postgres'];
const maxBuffer = 512 * 1024 * 1024;

function run(args, options = {}) {
  const result = spawnSync('docker', [...compose, ...args], {
    cwd: process.cwd(),
    encoding: options.binary ? undefined : 'utf8',
    input: options.input,
    maxBuffer,
  });
  if (result.status !== 0) {
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : result.stderr;
    throw new Error(stderr?.trim() || `docker ${[...compose, ...args].join(' ')} failed`);
  }
  return result.stdout;
}

const user = String(run(['printenv', 'POSTGRES_USER'])).trim();
const sourceDatabase = String(run(['printenv', 'POSTGRES_DB'])).trim();
if (!user || !sourceDatabase)
  throw new Error('Postgres container is missing POSTGRES_USER/POSTGRES_DB');

const restoreDatabase = `hiresense_restore_check_${Date.now()}`;
const tableCountSql =
  "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';";
const migrationCountSql =
  'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;';

function scalar(database, sql) {
  return Number(String(run(['psql', '-U', user, '-d', database, '-Atc', sql])).trim());
}

let created = false;
try {
  const sourceTables = scalar(sourceDatabase, tableCountSql);
  const sourceMigrations = scalar(sourceDatabase, migrationCountSql);
  const dump = run(['pg_dump', '-U', user, '-d', sourceDatabase, '-Fc'], { binary: true });

  run(['createdb', '-U', user, restoreDatabase]);
  created = true;
  run(['pg_restore', '-U', user, '-d', restoreDatabase, '--no-owner', '--no-privileges'], {
    input: dump,
  });

  const restoredTables = scalar(restoreDatabase, tableCountSql);
  const restoredMigrations = scalar(restoreDatabase, migrationCountSql);
  if (restoredTables !== sourceTables)
    throw new Error(
      `Restored public table count mismatch: source=${sourceTables}, restored=${restoredTables}`,
    );
  if (restoredMigrations !== sourceMigrations)
    throw new Error(
      `Restored migration count mismatch: source=${sourceMigrations}, restored=${restoredMigrations}`,
    );

  console.log(
    `PostgreSQL backup/restore validated: ${restoredTables} public tables, ${restoredMigrations} completed migrations.`,
  );
} finally {
  if (created) run(['dropdb', '-U', user, '--if-exists', restoreDatabase]);
}
