#!/usr/bin/env bash
# Rehearses the beta rules of deploy.sh (release tags only, staged first, pre-deploy backup hook) in a temp
# IZI_ROOT with locally built images (no registry, no host step) and a fake pre-deploy command.
# Needs: docker, curl, openssl, jq. Run from anywhere (Linux CI, dev PC with Git Bash).
#
# Uses its own Compose project (izi-rehearsal-beta) and host ports 3200/9200; refuses to start if a real
# izi-beta project or those ports exist, but still: do not run it on the mini PC.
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
URL=http://127.0.0.1:3200/health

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
    IMAGE_TAG="$V1" "$COMPOSE" beta down -v --remove-orphans >/dev/null 2>&1
  fi
  rehearse_purge "$ENV_DIR"
  rm -rf "$IZI_ROOT" "$WORK" 2>/dev/null
  docker rmi "$IMAGE:$V1" "$IMAGE:$V2" >/dev/null 2>&1
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

# The fake pre-deploy command records its arguments and exits with $FAKE_PREDEPLOY_EXIT.
FAKE_LOG="$WORK/predeploy.log"
cat >"$WORK/fake-predeploy" <<'FAKE'
#!/bin/sh
printf '%s\n' "$*" >>"$FAKE_LOG"
exit "${FAKE_PREDEPLOY_EXIT:-0}"
FAKE
chmod +x "$WORK/fake-predeploy"
export FAKE_LOG IZI_PREDEPLOY="$WORK/fake-predeploy"

health_version() { curl -sS --max-time 10 "$URL" | jq -r .version; }

# Listing with checksums of everything except data/ (databases change while they run).
snapshot() {
  (cd "$IZI_ROOT" && find . -path '*/data' -prune -o -type f -print0 | sort -z | xargs -0 sha256sum)
}

# refused <code> <label> <tag>: deploy.sh must exit with <code> and change nothing.
refused() {
  local want="$1" label="$2" tag="$3" rc=0 before after
  before="$(snapshot)"
  "$DEPLOY" beta "$tag" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq "$want" ] || fail "$label exited $rc, expected $want"
  after="$(snapshot)"
  [ "$before" = "$after" ] || fail "$label changed IZI_ROOT"
  if [ -n "$("$COMPOSE" beta ps -q 2>/dev/null)" ]; then fail "$label started a container"; fi
  [ ! -e "$WORK/predeploy.log" ] || fail "$label called the pre-deploy command"
}

echo "== build images"
for v in "$V1" "$V2"; do
  docker build -q -f "$REPO_DIR/apps/api/Dockerfile" --build-arg "APP_VERSION=$v" -t "$IMAGE:$v" "$REPO_DIR" >/dev/null ||
    fail "building $v failed"
done

mkdir -p "$ENV_DIR" "$STATUS_DIR"
"$DEPLOY_DIR/scripts/init-env.sh" beta >/dev/null || fail "init-env.sh beta failed"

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
printf '[{"version":"%s","deployedAt":"2026-01-01T00:00:00Z"},{"version":"%s","deployedAt":"2026-01-02T00:00:00Z"}]\n' "$V1" "$V2" >"$HISTORY"

echo "== first beta deploy ($V1), no backup"
"$DEPLOY" beta "$V1" || fail "first beta deploy failed"
[ ! -e "$FAKE_LOG" ] || fail "pre-deploy ran on the first deploy"
[ "$(health_version)" = "$V1" ] || fail "/health does not report $V1"
grep -qx "IMAGE_TAG=$V1" "$ENV_DIR/deployed.env" || fail "deployed.env does not say $V1"

echo "== failing pre-deploy backup blocks the deploy"
env_before="$(rehearse_checksum "$ENV_DIR/deployed.env")"
API_ID="$("$COMPOSE" beta ps -q api)"
rc=0
out="$(FAKE_PREDEPLOY_EXIT=1 "$DEPLOY" beta "$V2" 2>&1)" || rc=$?
[ "$rc" -eq 1 ] || fail "deploy with a failing backup exited $rc, expected 1"
grep -q 'pre-deploy backup failed; nothing changed' <<<"$out" || fail "no pre-deploy failure message"
[ "$(cat "$FAKE_LOG")" = "$V1 $V2" ] || fail "pre-deploy was called with '$(cat "$FAKE_LOG")', expected '$V1 $V2'"
[ "$(health_version)" = "$V1" ] || fail "/health no longer reports $V1"
[ "$("$COMPOSE" beta ps -q api)" = "$API_ID" ] || fail "the running API container was replaced"
grep -qx "IMAGE_TAG=$V1" "$ENV_DIR/deployed.env" || fail "deployed.env changed"
[ "$env_before" = "$(rehearse_checksum "$ENV_DIR/deployed.env")" ] || fail "deployed.env bytes changed"

echo "== successful pre-deploy backup lets the deploy through"
rm -f "$FAKE_LOG"
FAKE_PREDEPLOY_EXIT=0 "$DEPLOY" beta "$V2" || fail "deploy with a working backup failed"
[ "$(cat "$FAKE_LOG")" = "$V1 $V2" ] || fail "pre-deploy was called with '$(cat "$FAKE_LOG")', expected '$V1 $V2'"
[ "$(health_version)" = "$V2" ] || fail "/health does not report $V2"
grep -qx "IMAGE_TAG=$V2" "$ENV_DIR/deployed.env" || fail "deployed.env does not say $V2"
