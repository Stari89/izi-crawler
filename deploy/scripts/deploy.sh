#!/usr/bin/env bash
# Usage: deploy.sh <staging|beta> <image-tag>   (run from a checkout of the repo)
# Deploys the API and the web at one tag, migration first. In order: validate everything (both images must
# exist for the tag); beta's pre-deploy backup; add missing .env keys; pull; check that both images are one
# build (exit 1 otherwise, before anything starts); migrate against the new image
# while the old API keeps running; swap the API and wait for /health; bring up the web and wait for
# /version.json; only then record the deploy (deployed.env, status files); host files.
# Env: IZI_ROOT, IZI_SKIP_PULL=1 (local images), IZI_SKIP_HOST=1 (skip www/Caddy install),
# IZI_PREDEPLOY (beta's pre-deploy backup command; default sudo -n /usr/local/sbin/izi-backup-predeploy).
# Roll back by deploying an older tag. A failed API or web swap is not rolled back automatically.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"
COMPOSE="$SCRIPT_DIR/compose.sh"

HEALTH_TIMEOUT=60
WEB_TIMEOUT=60
HISTORY_KEEP=50

env_name="${1:-}"
tag="${2:-}"

# 1. Validate everything before changing anything.
require_env_name "$env_name"
if ! [[ "$tag" =~ ^(main|sha-[0-9a-f]{7}|v[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  echo "error: image tag must be main, sha-<7 hex> or vX.Y.Z, got '$tag'" >&2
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
# Only the port lines are read; .env holds secrets and is never sourced or printed.
api_port="$(grep -E '^API_HOST_PORT=[0-9]+$' "$dir/.env" | head -n 1 | cut -d= -f2 || true)"
if [ -z "$api_port" ]; then
  echo "error: API_HOST_PORT is missing or invalid in $dir/.env" >&2
  exit 2
fi
# WEB_HOST_PORT may be missing (an .env from before the web; added below), but not malformed.
# Not grep -q: with pipefail, an early exit could fail the first grep with SIGPIPE.
if grep -E '^WEB_HOST_PORT=' "$dir/.env" | grep -vE '^WEB_HOST_PORT=[0-9]+$' >/dev/null; then
  echo "error: WEB_HOST_PORT is invalid in $dir/.env" >&2
  exit 2
fi
web_port="$(grep -E '^WEB_HOST_PORT=[0-9]+$' "$dir/.env" | head -n 1 | cut -d= -f2 || true)"
web_port="${web_port:-$(env_default "$env_name" WEB_HOST_PORT)}"
command -v jq >/dev/null 2>&1 || {
  echo "error: jq is required" >&2
  exit 2
}

# Beta takes release tags that staging has already run, and is backed up before it changes.
predeploy_old=""
if [ "$env_name" = "beta" ]; then
  if ! [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "error: beta only takes release tags (vX.Y.Z), got '$tag'" >&2
    exit 2
  fi
  require_staged_version "$tag" "$IZI_ROOT/www/status/staging-history.json"
  if [ -f "$dir/deployed.env" ]; then
    predeploy_old="$(grep -E '^IMAGE_TAG=v[0-9]+\.[0-9]+\.[0-9]+$' "$dir/deployed.env" | head -n 1 | cut -d= -f2)"
    if [ -z "$predeploy_old" ]; then
      echo "error: IMAGE_TAG in $dir/deployed.env is not a release tag; cannot take a pre-deploy backup" >&2
      exit 2
    fi
  fi
fi

# Both images must exist for the tag: one tag deploys the API and the web together.
require_image "ghcr.io/stari89/izi-crawler-api:$tag"
require_image "ghcr.io/stari89/izi-crawler-web:$tag"

# Pre-deploy backup (beta, not the first deploy): a failure stops the deploy before any file is copied or image pulled.
if [ "$env_name" = "beta" ]; then
  if [ -n "$predeploy_old" ]; then
    # Split into words on purpose: IZI_PREDEPLOY is a command plus optional arguments.
    read -r -a predeploy_cmd <<<"${IZI_PREDEPLOY:-sudo -n /usr/local/sbin/izi-backup-predeploy}"
    if ! "${predeploy_cmd[@]}" "$predeploy_old" "$tag"; then
      log "pre-deploy backup failed; nothing changed"
      exit 1
    fi
  else
    log "first beta deploy; no pre-deploy backup"
  fi
fi

# 2. Environment directory. Keys added since the .env was created get their defaults: after the backup, so
# a failed backup leaves .env untouched, and before the first Compose call, which needs them.
if ! ensure_env_keys "$env_name" "$dir/.env" WEB_HOST_PORT CORS_ORIGINS AUTH_TOKEN_SECRET; then
  log "could not add the missing keys to $dir/.env"
  exit 1
fi
cp "$DEPLOY_DIR/compose.yml" "$dir/compose.yml"
cp "$DEPLOY_DIR/garage/garage.toml" "$dir/garage.toml"
mkdir -p "$dir/data/postgres" "$dir/data/garage"

# 3. Migrate first. IMAGE_TAG in the environment overrides deployed.env.
export IMAGE_TAG="$tag"
log "deploying $env_name: $tag"
if [ "${IZI_SKIP_PULL:-}" != "1" ]; then
  "$COMPOSE" "$env_name" pull api migrate web
fi
# Both images must be one build before anything starts, migrates or is swapped.
require_same_build "ghcr.io/stari89/izi-crawler-api:$tag" "ghcr.io/stari89/izi-crawler-web:$tag" "$tag"
"$COMPOSE" "$env_name" up -d --wait postgres garage
if ! "$COMPOSE" "$env_name" run --rm -T migrate; then
  log "migration failed; the running API is untouched"
  exit 1
fi

# 4. Swap the API and wait for it.
"$COMPOSE" "$env_name" up -d --wait --wait-timeout 120 api || {
  log "the new API did not become healthy"
  exit 1
}

health_file="$(mktemp)"
tmp_files=()
cleanup() { rm -f "$health_file" ${tmp_files[@]+"${tmp_files[@]}"}; }
trap cleanup EXIT
version=""
deadline=$((SECONDS + HEALTH_TIMEOUT))
while :; do
  code="$(curl -sS --max-time 5 -o "$health_file" -w '%{http_code}' "http://127.0.0.1:$api_port/health" 2>/dev/null)" || code=000
  if [ "$code" = "200" ]; then
    version="$(jq -r '.version // empty' <"$health_file" 2>/dev/null || true)"
    version_matches "$tag" "$version" && break
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    log "/health did not report the expected version within ${HEALTH_TIMEOUT}s (last HTTP $code, version '${version}')"
    exit 1
  fi
  sleep 2
done
log "healthy, version $version"

# 5. Bring up the web and wait for it. It must also report the API's version: a backstop to the same-build
# check before the migration.
"$COMPOSE" "$env_name" up -d --wait --wait-timeout 120 web || {
  log "the new web did not become healthy"
  exit 1
}
web_version=""
deadline=$((SECONDS + WEB_TIMEOUT))
while :; do
  code="$(curl -sS --max-time 5 -o "$health_file" -w '%{http_code}' "http://127.0.0.1:$web_port/version.json" 2>/dev/null)" || code=000
  if [ "$code" = "200" ]; then
    web_version="$(jq -r '.version // empty' <"$health_file" 2>/dev/null || true)"
    version_matches "$tag" "$web_version" && [ "$web_version" = "$version" ] && break
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    log "/version.json did not report the expected version within ${WEB_TIMEOUT}s (last HTTP $code, version '${web_version}', API version '${version}')"
    exit 1
  fi
  sleep 2
done
log "web healthy, version $web_version"

# 6. Record the deploy; every file is written next to its target and moved into place.
write_atomic() { # write_atomic <target> <content>; readable by Caddy
  local tmp
  tmp="$(mktemp "$(dirname "$1")/.tmp.XXXXXX")"
  tmp_files+=("$tmp")
  printf '%s\n' "$2" >"$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$1"
}

write_atomic "$dir/deployed.env" "IMAGE_TAG=$tag
WEB_IMAGE_TAG=$tag"

status_dir="$IZI_ROOT/www/status"
mkdir -p "$status_dir"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
status_json="$(jq -n --arg env "$env_name" --arg version "$version" --arg web "$web_version" --arg at "$now" \
  '{env: $env, version: $version, webVersion: $web, deployedAt: $at}')"
[ -n "$status_json" ] || {
  log "could not build the status JSON"
  exit 1
}
write_atomic "$status_dir/$env_name.json" "$status_json"

# A missing, empty or corrupt history starts over; it never fails the deploy or gets blanked by a jq error.
history="$status_dir/$env_name-history.json"
previous='[]'
if [ -f "$history" ]; then
  if jq -e 'type == "array"' <"$history" >/dev/null 2>&1; then
    previous="$(cat "$history")"
  else
    log "warning: $history is empty or not a JSON array; starting a new history"
  fi
fi
new_history="$(printf '%s\n' "$previous" |
  jq --arg version "$version" --arg web "$web_version" --arg at "$now" --argjson keep "$HISTORY_KEEP" \
    '. + [{version: $version, webVersion: $web, deployedAt: $at}] | .[-$keep:]')" || new_history=""
if [ -n "$new_history" ]; then
  write_atomic "$history" "$new_history"
else
  log "warning: could not update $history"
fi

# 7. Host files: static site, Caddy site file, reload.
host_step() {
  mkdir -p "$IZI_ROOT/www" "$IZI_ROOT/deploy/caddy" || return 1
  # Contents of deploy/www, dotfiles included, never status/ or apk/. No -e inside an `if`, so each
  # command is checked explicitly.
  local entry
  for entry in "$DEPLOY_DIR"/www/* "$DEPLOY_DIR"/www/.[!.]*; do
    [ -e "$entry" ] || continue
    case "$(basename "$entry")" in status | apk) continue ;; esac
    cp -a "$entry" "$IZI_ROOT/www/" || return 1
  done
  cp "$DEPLOY_DIR/caddy/izi-crawler.caddy" "$IZI_ROOT/deploy/caddy/" || return 1
  # Host scripts, deploy scripts, builder and screenshots scripts (never their test/ directories, nor
  # screenshots' node_modules): the root installer, init-keystore.sh and check-fence.sh run from here.
  # builder/ and screenshots/ source ../scripts/lib.sh, so they stay siblings.
  mkdir -p "$IZI_ROOT/deploy/host" "$IZI_ROOT/deploy/scripts" "$IZI_ROOT/deploy/builder" "$IZI_ROOT/deploy/screenshots" || return 1
  for entry in "$DEPLOY_DIR"/host/* "$DEPLOY_DIR"/host/.[!.]*; do
    [ -e "$entry" ] || continue
    [ "$(basename "$entry")" = test ] && continue
    cp -a "$entry" "$IZI_ROOT/deploy/host/" || return 1
  done
  for entry in "$DEPLOY_DIR"/scripts/* "$DEPLOY_DIR"/scripts/.[!.]*; do
    [ -e "$entry" ] || continue
    [ "$(basename "$entry")" = test ] && continue
    cp -a "$entry" "$IZI_ROOT/deploy/scripts/" || return 1
  done
  for entry in "$DEPLOY_DIR"/builder/* "$DEPLOY_DIR"/builder/.[!.]*; do
    [ -e "$entry" ] || continue
    [ "$(basename "$entry")" = test ] && continue
    cp -a "$entry" "$IZI_ROOT/deploy/builder/" || return 1
  done
  for entry in "$DEPLOY_DIR"/screenshots/* "$DEPLOY_DIR"/screenshots/.[!.]*; do
    [ -e "$entry" ] || continue
    case "$(basename "$entry")" in test | node_modules) continue ;; esac
    cp -a "$entry" "$IZI_ROOT/deploy/screenshots/" || return 1
  done
  sudo -n /usr/local/sbin/izi-caddy-apply || return 1
}
if [ "${IZI_SKIP_HOST:-}" != "1" ]; then
  if ! host_step; then
    log "deploy recorded; host step (www/Caddy) failed"
    exit 1
  fi
fi

log "deployed $env_name at $version"
