#!/usr/bin/env bash
# Shared helpers, meant to be sourced.

IZI_ROOT="${IZI_ROOT:-/srv/izi-crawler}"
# IZI_PROJECT_PREFIX (compose.sh, default "izi") is for rehearsals only: it keeps their Compose project
# apart from the real izi-<env> ones. Never set it for a real environment.

# env_dir <env>: directory holding one environment's compose file, .env, deployed.env and data/.
env_dir() {
  printf '%s/%s\n' "$IZI_ROOT" "$1"
}

# require_env_name <env>: only staging and beta exist; anything else exits 2.
require_env_name() {
  case "${1:-}" in
    staging | beta) ;;
    *)
      echo "error: environment must be 'staging' or 'beta', got '${1:-}'" >&2
      exit 2
      ;;
  esac
}

# log <msg>: timestamped line on stderr.
log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

# require_staged_version <version> <history_file>: exit 2 unless the file is a JSON array with an entry
# whose .version equals <version> (deploy.sh writes it on every successful staging deploy).
require_staged_version() {
  local version="$1" file="$2"
  if [ ! -f "$file" ]; then
    echo "error: $version has not been deployed to staging (no $file)" >&2
    exit 2
  fi
  if ! jq -e --arg v "$version" 'type == "array" and any(.[]; type == "object" and .version == $v)'     <"$file" >/dev/null 2>&1; then
    echo "error: $version is not in the staging history ($file); deploy it to staging first" >&2
    exit 2
  fi
}
