#!/usr/bin/env bash
# Rehearses the beta rules of deploy.sh (release tags only, staged first, pre-deploy backup hook) in a temp
# IZI_ROOT with locally built images (no registry, no host step) and a fake pre-deploy command.
# Needs: docker, curl, openssl, jq, and ghcr.io/stari89/izi-crawler-web:rehearsal (see rehearse-stack.sh).
# Run from anywhere (Linux CI, dev PC with Git Bash).
#
# Uses its own Compose project (izi-rehearsal-beta) and host ports 3200/9200/8200; refuses to start if a
# real izi-beta project or those ports exist, but still: do not run it on the mini PC.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
REPO_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=rehearse-lib.sh
. "$SCRIPT_DIR/rehearse-lib.sh"
fail() { rehearse_fail "$@"; }

command -v jq >/dev/null 2>&1 || fail "jq is required"

export IZI_PROJECT_PREFIX="$REHEARSAL_PREFIX"
export IZI_SKIP_PULL=1 IZI_SKIP_HOST=1

IMAGE=ghcr.io/stari89/izi-crawler-api
V1=v0.0.1
V2=v0.0.2
V3=v0.0.3 # staged, but with no web image
URL=http://127.0.0.1:3200/health
WEB_URL=http://127.0.0.1:8200/version.json

rehearse_guard

IZI_ROOT="$(mktemp -d)"
WORK="$(mktemp -d)"
export IZI_ROOT
ENV_DIR="$IZI_ROOT/beta"
STATUS_DIR="$IZI_ROOT/www/status"
HISTORY="$STATUS_DIR/staging-history.json"
DEPLOY="$DEPLOY_DIR/scripts/deploy.sh"
COMPOSE="$DEPLOY_DIR/scripts/compose.sh"

cleanup() {
  local code=$?
  set +e
  if [ -f "$ENV_DIR/compose.yml" ] && [ -f "$ENV_DIR/.env" ]; then
    # down interpolates the whole file; the .env may lack the newer keys at this point, so pass them too.
    # The secret is a dummy made here, never a literal.
    IMAGE_TAG="$V1" WEB_HOST_PORT=8200 CORS_ORIGINS='' AUTH_TOKEN_SECRET="$(printf 'x%.0s' $(seq 1 32))" "$COMPOSE" beta down -v --remove-orphans >/dev/null 2>&1
  fi
  rehearse_purge "$ENV_DIR"
  rm -rf "$IZI_ROOT" "$WORK" 2>/dev/null
  docker rmi "$IMAGE:$V1" "$IMAGE:$V2" "$IMAGE:$V3" "$WEB_IMAGE:$V1" "$WEB_IMAGE:$V2" >/dev/null 2>&1
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

# The fake pre-deploy command records its arguments, copies the .env it sees to $WORK/predeploy.env and
# exits with $FAKE_PREDEPLOY_EXIT.
FAKE_LOG="$WORK/predeploy.log"
FAKE_ENV_SEEN="$WORK/predeploy.env"
FAKE_ENV_SRC="$ENV_DIR/.env"
cat >"$WORK/fake-predeploy" <<'FAKE'
#!/bin/sh
printf '%s\n' "$*" >>"$FAKE_LOG"
cp "$FAKE_ENV_SRC" "$FAKE_ENV_SEEN"
exit "${FAKE_PREDEPLOY_EXIT:-0}"
FAKE
chmod +x "$WORK/fake-predeploy"
export FAKE_LOG FAKE_ENV_SEEN FAKE_ENV_SRC IZI_PREDEPLOY="$WORK/fake-predeploy"

health_version() { curl -sS --max-time 10 "$URL" | jq -r .version; }
web_version() { curl -sS --max-time 10 "$WEB_URL" | jq -r .version; }
# The running api container. The keys are passed because the rehearsal strips them from a .env whose
# compose.yml (from the last deploy) already needs them; on the host that compose.yml would be the old one.
api_id() { WEB_HOST_PORT=8200 CORS_ORIGINS='' AUTH_TOKEN_SECRET="$(printf 'x%.0s' $(seq 1 32))" "$COMPOSE" beta ps -q api; }

# Listing with checksums of everything except data/ (databases change while they run).
snapshot() {
  (cd "$IZI_ROOT" && find . -path '*/data' -prune -o -type f -print0 | sort -z | xargs -0 sha256sum)
}

# refused <code> <label> <tag>: deploy.sh must exit with <code>, change nothing, start or replace no
# container and not call the pre-deploy command.
refused() {
  local want="$1" label="$2" tag="$3" rc=0 before after ids
  before="$(snapshot)"
  # Before the first deploy there is no compose.yml yet, so ps fails: no containers.
  ids="$("$COMPOSE" beta ps -q 2>/dev/null || true)"
  "$DEPLOY" beta "$tag" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq "$want" ] || fail "$label exited $rc, expected $want"
  after="$(snapshot)"
  [ "$before" = "$after" ] || fail "$label changed IZI_ROOT"
  [ "$("$COMPOSE" beta ps -q 2>/dev/null || true)" = "$ids" ] || fail "$label started or replaced a container"
  [ ! -e "$WORK/predeploy.log" ] || fail "$label called the pre-deploy command"
}

echo "== build images"
for v in "$V1" "$V2"; do
  docker build -q -f "$REPO_DIR/apps/api/Dockerfile" --build-arg "APP_VERSION=$v" -t "$IMAGE:$v" "$REPO_DIR" >/dev/null ||
    fail "building $v failed"
  rehearse_web_image "$v"
done
docker tag "$IMAGE:$V1" "$IMAGE:$V3" || fail "tagging $V3 failed"

mkdir -p "$ENV_DIR" "$STATUS_DIR"
"$DEPLOY_DIR/scripts/init-env.sh" beta >/dev/null || fail "init-env.sh beta failed"
grep -qx 'WEB_HOST_PORT=8200' "$ENV_DIR/.env" || fail "WEB_HOST_PORT is not 8200"
grep -qx 'CORS_ORIGINS=https://beta.izi-crawler.dko.si' "$ENV_DIR/.env" || fail "CORS_ORIGINS is not beta's origin"

echo "== only release tags"
export FAKE_PREDEPLOY_EXIT=0
refused 2 "main" main
refused 2 "sha tag" sha-aaaaaaa
refused 2 "v1.2" v1.2

echo "== the tag must have been staged"
refused 2 "no staging history" "$V1"
printf '{' >"$HISTORY"
refused 2 "corrupt staging history" "$V1"
printf '[{"version":"%s","deployedAt":"2026-01-01T00:00:00Z"}]\n' "$V2" >"$HISTORY"
refused 2 "history without $V1" "$V1"
printf '[{"version":"%s","deployedAt":"2026-01-01T00:00:00Z"},{"version":"%s","deployedAt":"2026-01-02T00:00:00Z"},{"version":"%s","deployedAt":"2026-01-03T00:00:00Z"}]\n' "$V1" "$V2" "$V3" >"$HISTORY"

echo "== first beta deploy ($V1), no backup"
"$DEPLOY" beta "$V1" || fail "first beta deploy failed"
[ ! -e "$FAKE_LOG" ] || fail "pre-deploy ran on the first deploy"
[ "$(health_version)" = "$V1" ] || fail "/health does not report $V1"
grep -qx "IMAGE_TAG=$V1" "$ENV_DIR/deployed.env" || fail "deployed.env does not say $V1"
[ "$(web_version)" = "$V1" ] || fail "/version.json does not report $V1"

echo "== a staged tag with no web image"
refused 2 "staged tag with no web image" "$V3"

echo "== failing pre-deploy backup blocks the deploy"
# An existing beta from before the web: its .env lacks the new keys (and its final newline).
grep -vE '^(WEB_HOST_PORT|CORS_ORIGINS|AUTH_TOKEN_SECRET)=' "$ENV_DIR/.env" >"$WORK/env.stripped"
printf '%s' "$(cat "$WORK/env.stripped")" >"$ENV_DIR/.env"
rm -f "$WORK/env.stripped"
dotenv_before="$(rehearse_checksum "$ENV_DIR/.env")"
env_before="$(rehearse_checksum "$ENV_DIR/deployed.env")"
API_ID="$(api_id)"
rc=0
out="$(FAKE_PREDEPLOY_EXIT=1 "$DEPLOY" beta "$V2" 2>&1)" || rc=$?
[ "$rc" -eq 1 ] || fail "deploy with a failing backup exited $rc, expected 1"
grep -q 'pre-deploy backup failed; nothing changed' <<<"$out" || fail "no pre-deploy failure message"
[ "$(cat "$FAKE_LOG")" = "$V1 $V2" ] || fail "pre-deploy was called with '$(cat "$FAKE_LOG")', expected '$V1 $V2'"
[ "$(health_version)" = "$V1" ] || fail "/health no longer reports $V1"
[ "$(api_id)" = "$API_ID" ] || fail "the running API container was replaced"
grep -qx "IMAGE_TAG=$V1" "$ENV_DIR/deployed.env" || fail "deployed.env changed"
[ "$env_before" = "$(rehearse_checksum "$ENV_DIR/deployed.env")" ] || fail "deployed.env bytes changed"
[ "$dotenv_before" = "$(rehearse_checksum "$ENV_DIR/.env")" ] || fail "a failed backup still changed .env"

echo "== successful pre-deploy backup lets the deploy through"
rm -f "$FAKE_LOG"
out="$(FAKE_PREDEPLOY_EXIT=0 "$DEPLOY" beta "$V2" 2>&1)" || fail "deploy with a working backup failed: $out"
[ "$(cat "$FAKE_LOG")" = "$V1 $V2" ] || fail "pre-deploy was called with '$(cat "$FAKE_LOG")', expected '$V1 $V2'"
[ "$(health_version)" = "$V2" ] || fail "/health does not report $V2"
grep -qx "IMAGE_TAG=$V2" "$ENV_DIR/deployed.env" || fail "deployed.env does not say $V2"
if grep -qE '^(WEB_HOST_PORT|CORS_ORIGINS|AUTH_TOKEN_SECRET)=' "$FAKE_ENV_SEEN"; then
  fail "the pre-deploy backup saw the new keys; they must be added after it"
fi
grep -qx 'WEB_HOST_PORT=8200' "$ENV_DIR/.env" || fail "WEB_HOST_PORT=8200 was not added to beta's .env"
grep -qx 'CORS_ORIGINS=https://beta.izi-crawler.dko.si' "$ENV_DIR/.env" || fail "CORS_ORIGINS was not added to beta's .env"
grep -qE '^AUTH_TOKEN_SECRET=[0-9a-f]{64}$' "$ENV_DIR/.env" || fail "AUTH_TOKEN_SECRET was not added to beta's .env as 64 hex characters"
auth_secret="$(grep -E '^AUTH_TOKEN_SECRET=' "$ENV_DIR/.env" | cut -d= -f2-)"
if grep -qF -- "$auth_secret" <<<"$out"; then fail "the deploy printed the generated AUTH_TOKEN_SECRET"; fi
[ "$(web_version)" = "$V2" ] || fail "/version.json does not report $V2"

echo "== a second deploy leaves AUTH_TOKEN_SECRET unchanged"
auth_line="$(grep -E '^AUTH_TOKEN_SECRET=' "$ENV_DIR/.env")"
FAKE_PREDEPLOY_EXIT=0 "$DEPLOY" beta "$V2" >/dev/null 2>&1 || fail "redeploy of $V2 failed"
[ "$auth_line" = "$(grep -E '^AUTH_TOKEN_SECRET=' "$ENV_DIR/.env")" ] || fail "a second deploy changed AUTH_TOKEN_SECRET"
