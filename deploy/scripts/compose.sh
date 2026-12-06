#!/usr/bin/env bash
# Usage: compose.sh <staging|beta> <docker compose args...>
# Runs Compose for one environment with its .env and deployed.env.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"

env_name="${1:-}"
require_env_name "$env_name"
shift

dir="$(env_dir "$env_name")"
prefix="${IZI_PROJECT_PREFIX:-izi}"
case "$prefix" in
  '' | *[!a-z0-9-]*)
    echo "error: IZI_PROJECT_PREFIX must match [a-z0-9-]+" >&2
    exit 2
    ;;
esac
# deployed.env is written by the first successful deploy; until then IMAGE_TAG comes from the caller's
# environment (deploy.sh exports it) or Compose fails on the missing ${IMAGE_TAG:?}.
env_files=(--env-file "$dir/.env")
if [ -f "$dir/deployed.env" ]; then
  env_files+=(--env-file "$dir/deployed.env")
fi
exec docker compose -p "$prefix-$env_name" -f "$dir/compose.yml" "${env_files[@]}" "$@"
