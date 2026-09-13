# HireSense Internship Database Migrations

This directory initializes the **Internship** database baseline defined by
`docs/DATABASE.md`.

## Requirements

- PostgreSQL 18+
- A PostgreSQL image/build that includes pgvector
- Prisma ORM 7+
- `DATABASE_URL` pointing to the HireSense database

Example:

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/hiresense
```

## Migration order

Prisma applies the migration directories in lexical order:

1. `20260912000100_init` — extensions, schema, indexes, CHECKs, ownership FKs, triggers
2. `20260912000200_seed_internship` — roles, skill categories, system stages, AI pipelines

After migrations, run the TypeScript demo seed:

```powershell
pnpm prisma:seed
```

This upserts demo recruiter/candidate accounts, a company, canonical skills, and one published job.
Password for both demo users: `Password123!`.
Synthetic CV/JD files: `apps/api/test/fixtures/demo/`.

## Fresh database (rewrite baseline)

If you are recreating the DB after this squash:

```powershell
# from repo root — wipe Postgres volume, then bring it back
pnpm compose:dev:down
docker compose --profile dev down -v
pnpm compose:dev

# from apps/api
pnpm prisma migrate deploy
pnpm prisma generate
```

For local iterative development after the baseline is applied, use the normal
Prisma migrate workflow. For PostgreSQL-specific features, create migrations with
`--create-only`, edit the SQL, then apply them.

## Verify

```sql
SHOW timezone;
SELECT generate_public_id();

SELECT extname, extversion
FROM pg_extension
WHERE extname IN (
  'vector',
  'pg_trgm',
  'unaccent',
  'citext',
  'pgcrypto',
  'btree_gist'
)
ORDER BY extname;

SELECT code, pipeline_type, is_active
FROM ai_pipeline_versions
ORDER BY code;
```

Expected:

- timezone: `UTC`
- 12-character public ID returned by `generate_public_id()`
- all six extensions installed
- active pipelines: `resume-parser-v1.2`, `matching-baseline-v1`

## Important SQL-only behavior

Some database rules intentionally live in migration SQL rather than Prisma DSL:

- extensions
- UTC database default
- `set_updated_at()` triggers
- check constraints
- partial unique index for default resumes
- trigram indexes
- `NULLS NOT DISTINCT` stage uniqueness
- cross-table snapshot validation triggers
- database-generated `BIGINT` identity primary keys and 12-character `public_id` values for externally exposed entities

Do not remove these just because Prisma schema cannot express every detail.

The scalar fields `resumes.current_version_id`, `jobs.current_published_version_id`,
and `applications.current_match_run_id` intentionally do **not** declare normal
single-column Prisma relations. Their real database constraints are composite
foreign keys that guarantee the pointed row belongs to the same parent entity.
Those ownership constraints remain SQL-only by design.

## Internship database invariants

- Application snapshots an exact `job_version_id`.
- Application snapshots an exact `resume_version_id`.
- Job versions and resume versions are historical artifacts.
- AI parse/match output is run-based and versioned.
- `applications.current_match_run_id` is only a pointer to a selected run.
