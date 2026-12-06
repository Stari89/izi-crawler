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
