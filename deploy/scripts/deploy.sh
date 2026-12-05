#!/usr/bin/env bash
# Usage: deploy.sh <staging|beta> <image-tag>   (run from a checkout of the repo)
# Migration-first deploy: migrate against the new image while the old API keeps running, then swap the
# API, wait for /health, and only then record the deploy (deployed.env, status files).
# Env: IZI_ROOT, IZI_SKIP_PULL=1 (local images), IZI_SKIP_HOST=1 (skip www/Caddy install).
# Roll back by deploying an older tag. A failed API swap is not rolled back automatically.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"
COMPOSE="$SCRIPT_DIR/compose.sh"

HEALTH_TIMEOUT=60
HISTORY_KEEP=50

env_name="${1:-}"
tag="${2:-}"

# 1. Validate everything before changing anything.
require_env_name "$env_name"
if ! [[ "$tag" =~ ^(main|sha-[0-9a-f]{7,40}|v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  echo "error: image tag must be main, sha-<7-40 hex> or vX.Y.Z, got '$tag'" >&2
  exit 2
fi
dir="$(env_dir "$env_name")"
if [ ! -f "$dir/.env" ]; then
  echo "error: $dir/.env does not exist; run init-env.sh $env_name first" >&2
  exit 2
fi
case "$(uname -s)" in
  MINGW* | MSYS*) ;; # NTFS cannot hold mode 600
  *)
    mode="$(stat -c %a "$dir/.env")"
    if [ "$mode" != "600" ]; then
      echo "error: $dir/.env has mode $mode, expected 600" >&2
      exit 2
    fi
    ;;
esac
# Only this one line is read; .env holds secrets and is never sourced or printed.
api_port="$(grep -E '^API_HOST_PORT=[0-9]+$' "$dir/.env" | head -n 1 | cut -d= -f2)"
if [ -z "$api_port" ]; then
  echo "error: API_HOST_PORT is missing or invalid in $dir/.env" >&2
  exit 2
fi
command -v jq >/dev/null 2>&1 || {
  echo "error: jq is required" >&2
  exit 2
}

# 2. Environment directory.
cp "$DEPLOY_DIR/compose.yml" "$dir/compose.yml"
cp "$DEPLOY_DIR/garage/garage.toml" "$dir/garage.toml"
mkdir -p "$dir/data/postgres" "$dir/data/garage"

# 3. Migrate first. IMAGE_TAG in the environment overrides deployed.env.
export IMAGE_TAG="$tag"
log "deploying $env_name: $tag"
if [ "${IZI_SKIP_PULL:-}" != "1" ]; then
  "$COMPOSE" "$env_name" pull api migrate
fi
"$COMPOSE" "$env_name" up -d --wait postgres garage
if ! "$COMPOSE" "$env_name" run --rm -T migrate; then
  log "migration failed; the running API is untouched"
  exit 1
fi

# 4. Swap the API and wait for it.
"$COMPOSE" "$env_name" up -d --wait api || {
  log "the new API did not become healthy"
  exit 1
}

health_file="$(mktemp)"
trap 'rm -f "$health_file"' EXIT
version=""
deadline=$((SECONDS + HEALTH_TIMEOUT))
while :; do
  code="$(curl -sS --max-time 5 -o "$health_file" -w '%{http_code}' "http://127.0.0.1:$api_port/health" 2>/dev/null)" || code=000
  if [ "$code" = "200" ]; then
    version="$(jq -r '.version // empty' <"$health_file" 2>/dev/null || true)"
    case "$tag" in
      main) [[ "$version" =~ ^sha-[0-9a-f]{7,40}$ ]] && break ;;
      *) [ "$version" = "$tag" ] && break ;;
    esac
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    log "/health did not report the expected version within ${HEALTH_TIMEOUT}s (last HTTP $code, version '${version}')"
    exit 1
  fi
  sleep 2
done
log "healthy, version $version"

# 5. Record the deploy; every file is written next to its target and moved into place.
write_atomic() { # write_atomic <target>; content on stdin; readable by Caddy
  local tmp
  tmp="$(mktemp "$(dirname "$1")/.tmp.XXXXXX")"
  cat >"$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$1"
}

printf 'IMAGE_TAG=%s\n' "$tag" | write_atomic "$dir/deployed.env"

status_dir="$IZI_ROOT/www/status"
mkdir -p "$status_dir"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
jq -n --arg env "$env_name" --arg version "$version" --arg at "$now" \
  '{env: $env, version: $version, deployedAt: $at}' | write_atomic "$status_dir/$env_name.json"

history="$status_dir/$env_name-history.json"
previous='[]'
[ -f "$history" ] && previous="$(cat "$history")"
printf '%s\n' "$previous" |
  jq --arg version "$version" --arg at "$now" --argjson keep "$HISTORY_KEEP" \
    '. + [{version: $version, deployedAt: $at}] | .[-$keep:]' | write_atomic "$history"

# 6. Host files: static site, Caddy site file, reload.
if [ "${IZI_SKIP_HOST:-}" != "1" ]; then
  mkdir -p "$IZI_ROOT/www" "$IZI_ROOT/deploy/caddy"
  for entry in "$DEPLOY_DIR"/www/*; do
    case "$(basename "$entry")" in status | apk) continue ;; esac
    cp -a "$entry" "$IZI_ROOT/www/"
  done
  cp "$DEPLOY_DIR/caddy/izi-crawler.caddy" "$IZI_ROOT/deploy/caddy/"
  sudo /usr/local/sbin/izi-caddy-apply
fi

log "deployed $env_name at $version"
