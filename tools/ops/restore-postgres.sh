#!/usr/bin/env bash
# Restore a custom-format HireSense PostgreSQL dump (made by backup-postgres.sh) into a NEW
# staging database. It never drops, renames, or overwrites any existing database.
#
#   OPS_BACKUP_RESTORE_CONFIRM=YES OPS_RESTORE_DATABASE=hiresense_restore_YYYYMMDD \
#     [OPS_BACKUP_SOURCE=local|external] ./tools/ops/restore-postgres.sh <path-to-dump-file>
#
# Guards (all checked before any database mutation):
#   - OPS_BACKUP_RESTORE_CONFIRM=YES
#   - OPS_RESTORE_DATABASE: required, ASCII lowercase letters/digits/underscore, <= 63 bytes,
#     prefix `hiresense_restore_`, different from the source database, and not yet existing
#     (createdb fails otherwise; the staging database is never reused).
#   - the `.sha256` sidecar next to the dump is required and must match; `pg_restore --list`
#     must read the archive.
#
# OPS_BACKUP_SOURCE (same contract as backup-postgres.sh):
#   local    (default) the Compose postgres and migrate services selected by
#            OPS_COMPOSE_CONFIG_FILE (required), optional OPS_COMPOSE_PROJECT and
#            OPS_COMPOSE_GPU=true.
#   external host psql/pg_restore/createdb clients against explicit
#            PGHOST/PGPORT/PGUSER/PGDATABASE (PGPASSWORD/PGSSLMODE/PGSSLROOTCERT/
#            PGSSLCERT/PGSSLKEY are honoured, also for the migration). Never falls back to Docker.
#
# After restore + `prisma migrate deploy` on the staging database, every active session and
# push subscription in it is revoked (and pending push deliveries skipped). Cutover is a
# separate, owner-approved step: stop the app, point DATABASE_URL/the database name at the
# staging database, and keep the old database as the rollback. Nothing is restarted here.
#
# Relative dump paths are resolved from the repository root, not the caller's directory.
set -euo pipefail
umask 077
# Byte-wise semantics: name validation and the 63-byte limit must not depend on the caller's locale.
export LC_ALL=C

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOL_NAME="restore-postgres"
# shellcheck source=tools/ops/common.sh
source "$SCRIPT_DIR/common.sh"

USAGE="Usage: OPS_BACKUP_RESTORE_CONFIRM=YES OPS_RESTORE_DATABASE=hiresense_restore_<name> [OPS_BACKUP_SOURCE=local|external] ./tools/ops/restore-postgres.sh <path-to-dump-file>"

if [[ "${OPS_BACKUP_RESTORE_CONFIRM:-}" != "YES" ]]; then
  echo "[$TOOL_NAME] Refusing to restore: OPS_BACKUP_RESTORE_CONFIRM must be set to 'YES' to proceed." >&2
  echo "$USAGE" >&2
  exit 1
fi

OPS_BACKUP_SOURCE="${OPS_BACKUP_SOURCE:-local}"
validate_source

DUMP_FILE="${1:-${OPS_BACKUP_DUMP_FILE:-}}"
if [[ -z "$DUMP_FILE" ]]; then
  echo "$USAGE" >&2
  fail "no dump file specified"
fi
if ! is_absolute_path "$DUMP_FILE"; then
  DUMP_FILE="$REPO_ROOT/$DUMP_FILE"
fi
[[ -f "$DUMP_FILE" ]] || fail "dump file '$DUMP_FILE' does not exist"

RESTORE_PREFIX="hiresense_restore_"
RESTORE_DATABASE="${OPS_RESTORE_DATABASE:-}"
[[ -n "$RESTORE_DATABASE" ]] || fail "OPS_RESTORE_DATABASE is required (a new database named ${RESTORE_PREFIX}<name>)"
[[ "$RESTORE_DATABASE" =~ ^[a-z0-9_]+$ ]] \
  || fail "OPS_RESTORE_DATABASE must contain only ASCII lowercase letters, digits and underscores"
(( ${#RESTORE_DATABASE} <= 63 )) || fail "OPS_RESTORE_DATABASE must be at most 63 bytes"
[[ "$RESTORE_DATABASE" == "$RESTORE_PREFIX"* && "$RESTORE_DATABASE" != "$RESTORE_PREFIX" ]] \
  || fail "OPS_RESTORE_DATABASE must start with '$RESTORE_PREFIX' followed by a name"

urlencode() {
  local LC_ALL=C
  local value="$1" out="" char hex i
  for ((i = 0; i < ${#value}; i++)); do
    char="${value:i:1}"
    case "$char" in
      [a-zA-Z0-9.~_-]) out+="$char" ;;
      *)
        printf -v hex '%%%02X' "'$char"
        out+="$hex"
        ;;
    esac
  done
  printf '%s' "$out"
}

if [[ "$OPS_BACKUP_SOURCE" == "external" ]]; then
  if [[ -z "${PGHOST:-}" || -z "${PGPORT:-}" || -z "${PGUSER:-}" || -z "${PGDATABASE:-}" ]]; then
    fail "PGHOST, PGPORT, PGUSER, and PGDATABASE are required when OPS_BACKUP_SOURCE=external"
  fi
  for tool in psql pg_restore createdb pnpm; do
    require_command "$tool" "External mode uses host clients and will not fall back to local Docker."
  done
else
  require_command docker "Local mode restores through the Compose postgres and migrate services."
  require_command node "Local mode runs Compose through scripts/run-scoped-env.mjs."
  select_compose
fi
require_sha256_tool

# --- checksum sidecar (required) --------------------------------------------
CHECKSUM_FILE="${DUMP_FILE%.dump}.sha256"
[[ -f "$CHECKSUM_FILE" ]] || fail "checksum sidecar '$CHECKSUM_FILE' is required but missing"
log "Verifying checksum against $CHECKSUM_FILE..."
DUMP_NAME="$(basename "$DUMP_FILE")"
EXPECTED_SUM="$(awk -v name="$DUMP_NAME" '{ file = $2; sub(/^\*/, "", file); if (file == name) { print $1; exit } }' "$CHECKSUM_FILE")"
[[ -n "$EXPECTED_SUM" ]] || fail "checksum file '$CHECKSUM_FILE' has no entry for '$DUMP_NAME'"
ACTUAL_SUM="$(sha256_of "$DUMP_FILE")"
[[ "$ACTUAL_SUM" == "$EXPECTED_SUM" ]] || fail "checksum mismatch for '$DUMP_FILE'"

# --- dump readability and target reachability (before anything is created) ---
log "Validating dump archive..."
if [[ "$OPS_BACKUP_SOURCE" == "external" ]]; then
  pg_restore --list "$DUMP_FILE" > /dev/null || fail "'$DUMP_FILE' is not a readable pg_restore archive"
else
  compose exec -T postgres pg_restore --list < "$DUMP_FILE" > /dev/null || fail "'$DUMP_FILE' is not a readable pg_restore archive"
  resolve_local_identity
  compose exec -T postgres pg_isready -U "$PGUSER" > /dev/null || fail "Compose postgres service is not running or not ready"
fi
[[ "$RESTORE_DATABASE" != "$PGDATABASE" ]] || fail "OPS_RESTORE_DATABASE must differ from the source database '$PGDATABASE'"

# --- staging connection URL used for the external-mode migration -------------
ENCODED_USER="$(urlencode "$PGUSER")"
ENCODED_PASSWORD=""
[[ -n "${PGPASSWORD:-}" ]] && ENCODED_PASSWORD=":$(urlencode "$PGPASSWORD")"
STAGING_URL="postgresql://${ENCODED_USER}${ENCODED_PASSWORD}@${PGHOST:-}:${PGPORT:-}/${RESTORE_DATABASE}?schema=public"
for pair in sslmode:PGSSLMODE sslrootcert:PGSSLROOTCERT sslcert:PGSSLCERT sslkey:PGSSLKEY; do
  param="${pair%%:*}"
  variable="${pair#*:}"
  [[ -n "${!variable:-}" ]] && STAGING_URL+="&${param}=$(urlencode "${!variable}")"
done

TABLE_COUNT_SQL="SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';"
MIGRATION_COUNT_SQL='SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;'
# Same effect as AuthSessionsRepository.revoke for every row: sessions revoked, their push
# subscriptions revoked, pending push deliveries skipped. One transaction.
REVOKE_SQL="BEGIN;
UPDATE public.notification_deliveries SET status = 'SKIPPED' WHERE status = 'PENDING' AND subscription_id IN (SELECT id FROM public.web_push_subscriptions WHERE revoked_at IS NULL);
UPDATE public.web_push_subscriptions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL;
UPDATE public.auth_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE revoked_at IS NULL;
COMMIT;"

STAGING_CREATED=false
CREATE_ATTEMPTED=false
on_exit() {
  local status=$?
  if [[ $status -ne 0 && "$CREATE_ATTEMPTED" == "true" ]]; then
    if [[ "$STAGING_CREATED" == "true" ]]; then
      echo "[$TOOL_NAME] RESTORE FAILED: staging database '$RESTORE_DATABASE' is NOT usable. Nothing was dropped or deleted; choose a new OPS_RESTORE_DATABASE name when re-running." >&2
    else
      echo "[$TOOL_NAME] RESTORE FAILED: could not create staging database '$RESTORE_DATABASE' (it may already exist). Nothing was dropped or modified; choose a new OPS_RESTORE_DATABASE name." >&2
    fi
  fi
}
trap on_exit EXIT

run_sql() {
  if [[ "$OPS_BACKUP_SOURCE" == "external" ]]; then
    psql -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$RESTORE_DATABASE" -v ON_ERROR_STOP=1 -Atc "$1"
  else
    compose exec -T postgres psql -U "$PGUSER" -d "$RESTORE_DATABASE" -v ON_ERROR_STOP=1 -Atc "$1"
  fi
}

# --- create + restore into the NEW staging database ---------------------------
log "Restoring '$DUMP_FILE' into NEW staging database '$RESTORE_DATABASE' ($OPS_BACKUP_SOURCE); '$PGDATABASE' is not touched..."
CREATE_ATTEMPTED=true
if [[ "$OPS_BACKUP_SOURCE" == "external" ]]; then
  createdb -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" "$RESTORE_DATABASE"
  STAGING_CREATED=true
  pg_restore -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$RESTORE_DATABASE" --exit-on-error --no-owner --no-privileges "$DUMP_FILE"
else
  compose exec -T postgres createdb -U "$PGUSER" "$RESTORE_DATABASE"
  STAGING_CREATED=true
  compose exec -T postgres pg_restore -U "$PGUSER" -d "$RESTORE_DATABASE" --exit-on-error --no-owner --no-privileges < "$DUMP_FILE"
fi
TABLE_COUNT="$(run_sql "$TABLE_COUNT_SQL")"
MIGRATION_COUNT="$(run_sql "$MIGRATION_COUNT_SQL")"

TABLE_COUNT="$(printf '%s' "$TABLE_COUNT" | tr -d '[:space:]')"
MIGRATION_COUNT="$(printf '%s' "$MIGRATION_COUNT" | tr -d '[:space:]')"
[[ "$TABLE_COUNT" =~ ^[0-9]+$ && "$TABLE_COUNT" -gt 0 ]] || fail "restored database has no public tables (count='$TABLE_COUNT')"
[[ "$MIGRATION_COUNT" =~ ^[0-9]+$ && "$MIGRATION_COUNT" -gt 0 ]] || fail "restored database has no completed migrations (count='$MIGRATION_COUNT')"
log "Staging database restored: $TABLE_COUNT public tables, $MIGRATION_COUNT completed migrations."

log "Running prisma migrate deploy against the staging database..."
if [[ "$OPS_BACKUP_SOURCE" == "external" ]]; then
  DATABASE_URL="$STAGING_URL" pnpm --dir "$REPO_ROOT/apps/api" exec prisma migrate deploy
else
  compose run --rm --no-deps -e "BACKEND_DATABASE_NAME=$RESTORE_DATABASE" migrate
fi

log "Revoking every session and push subscription in the staging database..."
run_sql "$REVOKE_SQL" > /dev/null

log "Restore completed successfully into staging database '$RESTORE_DATABASE': $TABLE_COUNT public tables, $MIGRATION_COUNT migrations, all sessions and push subscriptions revoked."
log "Existing database '$PGDATABASE' was not modified and remains the rollback. Cutover is a separate owner step: verify the object-store snapshot, then stop the app and point DATABASE_URL / the database name at '$RESTORE_DATABASE'. Nothing was restarted."
