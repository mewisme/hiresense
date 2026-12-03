#!/usr/bin/env bash
# Shared helpers for backup-postgres.sh and restore-postgres.sh. Source it; never run it.
# The caller sets TOOL_NAME (log prefix) and SCRIPT_DIR before sourcing.

REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd -P)"

log() { echo "[$TOOL_NAME] $*"; }
fail() {
  echo "[$TOOL_NAME] Error: $*" >&2
  exit "${2:-1}"
}

require_command() {
  command -v "$1" > /dev/null 2>&1 || fail "required command '$1' is not available in PATH. $2"
}

is_absolute_path() {
  [[ "$1" == /* || "$1" =~ ^[A-Za-z]:[\\/] ]]
}

# Prints the SHA-256 hex digest of a file using an already installed tool; no fallback to nothing.
sha256_of() {
  local file="$1"
  if command -v sha256sum > /dev/null 2>&1; then
    sha256sum "$file" | awk '{ print $1 }'
  elif command -v shasum > /dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{ print $1 }'
  else
    fail "sha256sum or shasum is required"
  fi
}

require_sha256_tool() {
  command -v sha256sum > /dev/null 2>&1 || command -v shasum > /dev/null 2>&1 \
    || fail "sha256sum or shasum is required; refusing to run without a checksum tool"
}

# Local mode always uses one explicit Compose selection: the config.yml that was used to deploy,
# an optional project name and the optional GPU overlay. Nothing is taken from an ambient
# environment file: every Compose call runs through the scoped launcher, which feeds the
# Compose interpolation variables from that config.yml.
#   OPS_COMPOSE_CONFIG_FILE (required)  OPS_COMPOSE_PROJECT (optional)  OPS_COMPOSE_GPU=true|false
COMPOSE_ARGS=()
COMPOSE_CONFIG_ABS=""
select_compose() {
  [[ -n "${OPS_COMPOSE_CONFIG_FILE:-}" ]] \
    || fail "OPS_COMPOSE_CONFIG_FILE is required in local mode (the config.yml used to deploy the stack)"
  [[ -f "$OPS_COMPOSE_CONFIG_FILE" ]] || fail "OPS_COMPOSE_CONFIG_FILE '$OPS_COMPOSE_CONFIG_FILE' does not exist"
  COMPOSE_CONFIG_ABS="$(cd "$(dirname "$OPS_COMPOSE_CONFIG_FILE")" && pwd -P)/$(basename "$OPS_COMPOSE_CONFIG_FILE")"
  COMPOSE_ARGS=(compose)
  if [[ -n "${OPS_COMPOSE_PROJECT:-}" ]]; then
    COMPOSE_ARGS+=(-p "$OPS_COMPOSE_PROJECT")
  fi
  COMPOSE_ARGS+=(--project-directory "$REPO_ROOT" --profile prod -f "$REPO_ROOT/compose.yaml")
  case "${OPS_COMPOSE_GPU:-false}" in
    true) COMPOSE_ARGS+=(-f "$REPO_ROOT/compose.gpu.yaml") ;;
    false | "") ;;
    *) fail "invalid OPS_COMPOSE_GPU value '$OPS_COMPOSE_GPU' (expected 'true' or 'false')" 2 ;;
  esac
}

compose() {
  node "$REPO_ROOT/scripts/run-scoped-env.mjs" compose --config "$COMPOSE_CONFIG_ABS" -- docker "${COMPOSE_ARGS[@]}" "$@"
}

validate_source() {
  case "$OPS_BACKUP_SOURCE" in
    local | external) ;;
    *) fail "invalid OPS_BACKUP_SOURCE value '$OPS_BACKUP_SOURCE' (expected 'local' or 'external')" 2 ;;
  esac
}

# Local mode: PGUSER/PGDATABASE (or INFRA_POSTGRES_USER/INFRA_POSTGRES_DB) when given, otherwise
# the values the selected Postgres container was started with.
resolve_local_identity() {
  PGUSER="${PGUSER:-${INFRA_POSTGRES_USER:-}}"
  PGDATABASE="${PGDATABASE:-${INFRA_POSTGRES_DB:-}}"
  if [[ -z "$PGUSER" ]]; then
    PGUSER="$(compose exec -T postgres printenv POSTGRES_USER | tr -d '\r\n')" \
      || fail "cannot read POSTGRES_USER from the Compose postgres service"
  fi
  if [[ -z "$PGDATABASE" ]]; then
    PGDATABASE="$(compose exec -T postgres printenv POSTGRES_DB | tr -d '\r\n')" \
      || fail "cannot read POSTGRES_DB from the Compose postgres service"
  fi
  [[ -n "$PGUSER" && -n "$PGDATABASE" ]] || fail "could not determine the local PostgreSQL user and database"
}
