#!/usr/bin/env bash
# Back up the HireSense PostgreSQL database (custom-format dump + schema + SHA-256 sidecar).
#
#   OPS_BACKUP_DIR=/abs/path/outside/checkout [OPS_BACKUP_SOURCE=local|external] \
#     ./tools/ops/backup-postgres.sh
#
# OPS_BACKUP_DIR   required, absolute, must resolve to a directory outside this checkout.
# OPS_BACKUP_SOURCE
#   local    (default) the Compose postgres service selected by OPS_COMPOSE_CONFIG_FILE
#            (required), optional OPS_COMPOSE_PROJECT and OPS_COMPOSE_GPU=true.
#   external host pg_dump against explicit PGHOST/PGPORT/PGUSER/PGDATABASE; never falls
#            back to Docker.
#
# The three artifacts are written under temporary names in OPS_BACKUP_DIR and only published
# under their final names after every one of them succeeded. The checksum sidecar is
# published last, so its presence marks a complete backup.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOL_NAME="backup-postgres"
# shellcheck source=tools/ops/common.sh
source "$SCRIPT_DIR/common.sh"

OPS_BACKUP_ENABLED="${OPS_BACKUP_ENABLED:-true}"
case "$OPS_BACKUP_ENABLED" in
  true) ;;
  false)
    log "App backup disabled"
    exit 0
    ;;
  *) fail "invalid OPS_BACKUP_ENABLED value '$OPS_BACKUP_ENABLED' (expected 'true' or 'false')" 2 ;;
esac

OPS_BACKUP_SOURCE="${OPS_BACKUP_SOURCE:-local}"
validate_source

if [[ -z "${OPS_BACKUP_DIR:-}" ]]; then
  fail "OPS_BACKUP_DIR is required: an absolute directory outside the checkout"
fi
is_absolute_path "$OPS_BACKUP_DIR" || fail "OPS_BACKUP_DIR must be an absolute path (got '$OPS_BACKUP_DIR')"
reject_inside_checkout() {
  case "$1/" in
    "$REPO_ROOT"/*) fail "OPS_BACKUP_DIR must be outside the repository checkout ($REPO_ROOT)" ;;
  esac
}
reject_inside_checkout "${OPS_BACKUP_DIR%/}"

require_sha256_tool

if [[ "$OPS_BACKUP_SOURCE" == "external" ]]; then
  if [[ -z "${PGHOST:-}" || -z "${PGPORT:-}" || -z "${PGUSER:-}" || -z "${PGDATABASE:-}" ]]; then
    fail "PGHOST, PGPORT, PGUSER, and PGDATABASE are required when OPS_BACKUP_SOURCE=external"
  fi
  require_command pg_dump "External mode uses the host pg_dump client and will not fall back to local Docker."
else
  require_command docker "Local mode dumps through the Compose postgres service."
  require_command node "Local mode runs Compose through scripts/run-scoped-env.mjs."
  select_compose
fi

mkdir -p "$OPS_BACKUP_DIR"
BACKUP_DIR="$(cd "$OPS_BACKUP_DIR" && pwd -P)"
reject_inside_checkout "$BACKUP_DIR"

TIMESTAMP="$(date +%F-%H%M%S)"
BASE="hiresense-$TIMESTAMP"
DUMP_NAME="$BASE.dump"
SCHEMA_NAME="$BASE.schema.sql"
CHECKSUM_NAME="$BASE.sha256"
for name in "$DUMP_NAME" "$SCHEMA_NAME" "$CHECKSUM_NAME"; do
  [[ ! -e "$BACKUP_DIR/$name" ]] || fail "'$BACKUP_DIR/$name' already exists; refusing to overwrite a backup"
done

TMP_DUMP="$BACKUP_DIR/.$DUMP_NAME.tmp.$$"
TMP_SCHEMA="$BACKUP_DIR/.$SCHEMA_NAME.tmp.$$"
TMP_CHECKSUM="$BACKUP_DIR/.$CHECKSUM_NAME.tmp.$$"
PUBLISHED=()
cleanup() {
  local status=$?
  rm -f "$TMP_DUMP" "$TMP_SCHEMA" "$TMP_CHECKSUM"
  if [[ $status -ne 0 ]]; then
    if [[ ${#PUBLISHED[@]} -gt 0 ]]; then
      rm -f "${PUBLISHED[@]}"
    fi
    echo "[$TOOL_NAME] BACKUP FAILED: no backup was published." >&2
  fi
}
trap cleanup EXIT

if [[ "$OPS_BACKUP_SOURCE" == "local" ]]; then
  resolve_local_identity
  log "Starting local backup for container database '$PGDATABASE' to $BACKUP_DIR..."
  compose exec -T postgres pg_dump -U "$PGUSER" -d "$PGDATABASE" -Fc > "$TMP_DUMP"
  compose exec -T postgres pg_dump -U "$PGUSER" -d "$PGDATABASE" --schema-only > "$TMP_SCHEMA"
else
  log "Starting external backup (host=$PGHOST, port=$PGPORT, user=$PGUSER, db=$PGDATABASE) to $BACKUP_DIR..."
  pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" -Fc -f "$TMP_DUMP"
  pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" --schema-only -f "$TMP_SCHEMA"
fi

[[ -s "$TMP_DUMP" ]] || fail "pg_dump produced an empty dump"
[[ -s "$TMP_SCHEMA" ]] || fail "pg_dump produced an empty schema file"

printf '%s  %s\n%s  %s\n' \
  "$(sha256_of "$TMP_DUMP")" "$DUMP_NAME" \
  "$(sha256_of "$TMP_SCHEMA")" "$SCHEMA_NAME" > "$TMP_CHECKSUM"

mv "$TMP_DUMP" "$BACKUP_DIR/$DUMP_NAME"
PUBLISHED+=("$BACKUP_DIR/$DUMP_NAME")
mv "$TMP_SCHEMA" "$BACKUP_DIR/$SCHEMA_NAME"
PUBLISHED+=("$BACKUP_DIR/$SCHEMA_NAME")
mv "$TMP_CHECKSUM" "$BACKUP_DIR/$CHECKSUM_NAME"
PUBLISHED+=("$BACKUP_DIR/$CHECKSUM_NAME")

log "Backup completed successfully:"
echo "  Dump:     $BACKUP_DIR/$DUMP_NAME"
echo "  Schema:   $BACKUP_DIR/$SCHEMA_NAME"
echo "  Checksum: $BACKUP_DIR/$CHECKSUM_NAME"
