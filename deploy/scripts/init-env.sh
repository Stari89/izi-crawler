#!/usr/bin/env bash
# Usage: init-env.sh <staging|beta>
# Creates $IZI_ROOT/<env>/.env (mode 600) from deploy/env.template with generated secrets.
# Refuses to touch an existing .env. Never prints a secret.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"

env_name="${1:-}"
require_env_name "$env_name"

case "$env_name" in
  staging) api_port=3100 garage_port=9100 ;;
  beta) api_port=3200 garage_port=9200 ;;
esac

dir="$(env_dir "$env_name")"
target="$dir/.env"
template="${IZI_ENV_TEMPLATE:-$SCRIPT_DIR/../env.template}"

command -v openssl >/dev/null 2>&1 || {
  echo "error: openssl is required" >&2
  exit 1
}
[ -f "$template" ] || {
  echo "error: template $template not found" >&2
  exit 1
}

if [ -e "$target" ]; then
  echo "error: $target already exists; not overwriting" >&2
  exit 1
fi

value_for() {
  case "$1" in
    DB_PASSWORD | GARAGE_ADMIN_TOKEN) openssl rand -hex 24 ;;
    S3_ACCESS_KEY) printf 'GK%s\n' "$(openssl rand -hex 12)" ;;
    S3_SECRET_KEY | GARAGE_RPC_SECRET) openssl rand -hex 32 ;;
    API_HOST_PORT) echo "$api_port" ;;
    GARAGE_HOST_PORT) echo "$garage_port" ;;
    *) echo "error: no generator for $1" >&2; return 1 ;;
  esac
}

# Create the directory with the default umask (parents of IZI_ROOT stay readable); only the file is private.
mkdir -p "$dir"
umask 077
tmp="$(mktemp "$dir/.env.XXXXXX")"
trap 'rm -f "$tmp"' EXIT

while IFS= read -r line || [ -n "$line" ]; do
  line="${line%$''}"
  case "$line" in
    '#'* | '') printf '%s\n' "$line" ;;
    *=)
      key="${line%=}"
      printf '%s=%s\n' "$key" "$(value_for "$key")"
      ;;
    *) printf '%s\n' "$line" ;;
  esac
done <"$template" >"$tmp"

if grep -qE '^[A-Z_][A-Z0-9_]*=$' "$tmp"; then
  echo "error: an empty value remained; nothing written" >&2
  exit 1
fi

chmod 600 "$tmp"
# ln fails if the target appeared meanwhile, unlike mv.
ln "$tmp" "$target"
log "created $target"
