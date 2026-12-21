#!/usr/bin/env bash
# Rehearses the staging Compose project in a temp IZI_ROOT, with locally built images.
# Needs: docker, curl, openssl. Run from anywhere (Linux CI, dev PC with Git Bash).
#
# Prerequisite: build both images first:
#   docker build -f apps/api/Dockerfile --build-arg APP_VERSION=rehearsal \
#     -t ghcr.io/stari89/izi-crawler-api:rehearsal .
#   docker build -f apps/mobile/Dockerfile --build-arg APP_VERSION=rehearsal \
#     -t ghcr.io/stari89/izi-crawler-web:rehearsal .
#
# Uses its own Compose project (izi-rehearsal-staging) and refuses to start if a real izi-staging project
# or host ports 3100/9100/8100 are in use, but still: do not run it on the mini PC.
# Uses host ports 3100, 9100 and 8100, so the dev infra (5432, 3900) can keep running.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
IMAGE_TAG_UNDER_TEST="${IMAGE_TAG_UNDER_TEST:-rehearsal}"

# shellcheck source-path=SCRIPTDIR source=rehearse-lib.sh
. "$SCRIPT_DIR/rehearse-lib.sh"
export IZI_PROJECT_PREFIX="$REHEARSAL_PREFIX"
fail() { rehearse_fail "$@"; }

# Collision guard, before anything is created or torn down.
rehearse_guard

IZI_ROOT="$(mktemp -d)"
export IZI_ROOT
ENV_DIR="$IZI_ROOT/staging"
INIT="$DEPLOY_DIR/scripts/init-env.sh"
COMPOSE="$DEPLOY_DIR/scripts/compose.sh"

cleanup() {
  local code=$?
  set +e
  if [ -f "$ENV_DIR/compose.yml" ] && [ -f "$ENV_DIR/.env" ]; then
    # down interpolates the whole file, so IMAGE_TAG needs some value; it does not pull anything.
    IMAGE_TAG=cleanup "$COMPOSE" staging down -v --remove-orphans >/dev/null 2>&1
  fi
  rehearse_purge "$ENV_DIR"
  rm -rf "$IZI_ROOT" 2>/dev/null
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

checksum() { rehearse_checksum "$1"; }

mkdir -p "$ENV_DIR/data/postgres" "$ENV_DIR/data/garage"
cp "$DEPLOY_DIR/compose.yml" "$ENV_DIR/compose.yml" || fail "deploy/compose.yml is missing"
cp "$DEPLOY_DIR/garage/garage.toml" "$ENV_DIR/garage.toml" || fail "deploy/garage/garage.toml is missing"

echo "== init-env.sh"
"$INIT" staging >/dev/null || fail "init-env.sh staging failed"
[ -f "$ENV_DIR/.env" ] || fail ".env was not created"

case "$(uname -s)" in
  MINGW* | MSYS*) echo "skip: .env mode check (NTFS cannot hold mode 600)" ;;
  *)
    mode="$(stat -c %a "$ENV_DIR/.env")"
    [ "$mode" = "600" ] || fail ".env mode is $mode, expected 600"
    ;;
esac

for key in DB_PASSWORD S3_ACCESS_KEY S3_SECRET_KEY GARAGE_RPC_SECRET GARAGE_ADMIN_TOKEN AUTH_TOKEN_SECRET; do
  grep -qE "^${key}=.+" "$ENV_DIR/.env" || fail "$key is empty in .env"
done
grep -qE '^AUTH_TOKEN_SECRET=[0-9a-f]{64}$' "$ENV_DIR/.env" || fail "AUTH_TOKEN_SECRET is not 64 hex characters"
grep -qx 'API_HOST_PORT=3100' "$ENV_DIR/.env" || fail "API_HOST_PORT is not 3100"
grep -qx 'GARAGE_HOST_PORT=9100' "$ENV_DIR/.env" || fail "GARAGE_HOST_PORT is not 9100"
grep -qx 'WEB_HOST_PORT=8100' "$ENV_DIR/.env" || fail "WEB_HOST_PORT is not 8100"
grep -qx 'CORS_ORIGINS=https://staging.izi-crawler.dko.si' "$ENV_DIR/.env" || fail "CORS_ORIGINS is not staging's origin"

before="$(checksum "$ENV_DIR/.env")"
rc=0
"$INIT" staging >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 1 ] || fail "second init-env.sh exited $rc, expected 1"
[ "$before" = "$(checksum "$ENV_DIR/.env")" ] || fail "second init-env.sh changed .env"

rc=0
"$INIT" prod >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 2 ] || fail "init-env.sh prod exited $rc, expected 2"

echo "== init-env.sh failure path"
bad_template="$IZI_ROOT/bad.template"
{ cat "$DEPLOY_DIR/env.template"; echo "NO_GENERATOR_KEY="; } >"$bad_template"
rc=0
IZI_ROOT="$IZI_ROOT/bad" IZI_ENV_TEMPLATE="$bad_template" "$INIT" beta >/dev/null 2>&1 || rc=$?
[ "$rc" -ne 0 ] || fail "init-env.sh succeeded with a key that has no generator"
[ ! -e "$IZI_ROOT/bad/beta/.env" ] || fail "init-env.sh published a .env on failure"
[ -z "$(find "$IZI_ROOT/bad" -name '.env.*' 2>/dev/null)" ] || fail "init-env.sh left a temp file"

echo "== compose.sh without deployed.env"
rc=0
"$COMPOSE" staging config >/dev/null 2>&1 || rc=$?
[ "$rc" -ne 0 ] || fail "compose.sh config succeeded without deployed.env"

echo "IMAGE_TAG=$IMAGE_TAG_UNDER_TEST" >"$ENV_DIR/deployed.env"

echo "== up"
"$COMPOSE" staging up -d --wait --wait-timeout 180 || {
  "$COMPOSE" staging ps -a >&2 || true
  "$COMPOSE" staging logs --tail 40 >&2 || true
  fail "stack did not become healthy"
}

echo "== migrate"
"$COMPOSE" staging run --rm migrate || fail "migrate failed"

echo "== /health"
body="$(curl -sS --max-time 10 -w '\n%{http_code}' http://127.0.0.1:3100/health)" || fail "curl /health failed"
code="${body##*$'\n'}"
json="${body%$'\n'*}"
[ "$code" = "200" ] || fail "/health returned $code: $json"
grep -q '"database":"up"' <<<"$json" || fail "database check is not up: $json"
grep -q '"storage":"up"' <<<"$json" || fail "storage check is not up: $json"
grep -q '"version":"rehearsal"' <<<"$json" || fail "unexpected version: $json"

echo "== web /version.json"
body="$(curl -sS --max-time 10 http://127.0.0.1:8100/version.json)" || fail "curl /version.json failed"
[ "$body" = '{"version":"rehearsal"}' ] || fail "unexpected /version.json: $body"

echo "== CORS"
# allow_origin <origin>: the Access-Control-Allow-Origin value /health sends for a request from <origin>.
allow_origin() {
  curl -sS --max-time 10 -o /dev/null -D - -H "Origin: $1" http://127.0.0.1:3100/health |
    tr -d '\r' | sed -n 's/^[Aa]ccess-[Cc]ontrol-[Aa]llow-[Oo]rigin: *//p'
}
got="$(allow_origin https://staging.izi-crawler.dko.si)"
[ "$got" = "https://staging.izi-crawler.dko.si" ] || fail "staging's origin got allow-origin '$got'"
got="$(allow_origin https://beta.izi-crawler.dko.si)"
[ -z "$got" ] || fail "beta's origin got allow-origin '$got' from staging"
