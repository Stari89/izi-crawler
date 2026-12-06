#!/usr/bin/env bash
# Rehearses deploy.sh in a temp IZI_ROOT with locally built images (no registry, no host step).
# Needs: docker, curl, openssl, jq. Run from anywhere (Linux CI, dev PC with Git Bash).
# Builds the API image twice from the repo: a good one (sha-aaaaaaa) and a broken one (sha-bbbbbbb,
# the good image with a data-source that throws, so its migration fails).
#
# Uses its own Compose project (izi-rehearsal-staging) and host ports 3100/9100; refuses to start if a real
# izi-staging project or those ports exist, but still: do not run it on the mini PC.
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
GOOD=sha-aaaaaaa
BAD=sha-bbbbbbb
URL=http://127.0.0.1:3100/health

rehearse_guard

IZI_ROOT="$(mktemp -d)"
WORK="$(mktemp -d)"
export IZI_ROOT
ENV_DIR="$IZI_ROOT/staging"
STATUS_DIR="$IZI_ROOT/www/status"
DEPLOY="$DEPLOY_DIR/scripts/deploy.sh"
COMPOSE="$DEPLOY_DIR/scripts/compose.sh"

cleanup() {
  local code=$?
  set +e
  if [ -f "$ENV_DIR/compose.yml" ] && [ -f "$ENV_DIR/.env" ]; then
    IMAGE_TAG="$GOOD" "$COMPOSE" staging down -v --remove-orphans >/dev/null 2>&1
  fi
  rehearse_purge "$ENV_DIR"
  rm -rf "$IZI_ROOT" "$WORK" 2>/dev/null
  docker rmi "$IMAGE:$GOOD" "$IMAGE:$BAD" >/dev/null 2>&1
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

# Listing with checksums of everything except data/ (databases change while they run).
snapshot() {
  (cd "$IZI_ROOT" && find . -path '*/data' -prune -o -type f -print0 | sort -z | xargs -0 sha256sum)
}

health_version() { curl -sS --max-time 10 "$URL" | jq -r .version; }

expect_exit() { # expect_exit <code> <label> <command...>
  local want="$1" label="$2" rc=0
  shift 2
  "$@" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq "$want" ] || fail "$label exited $rc, expected $want"
}

echo "== build images"
docker build -q -f "$REPO_DIR/apps/api/Dockerfile" --build-arg "APP_VERSION=$GOOD" -t "$IMAGE:$GOOD" "$REPO_DIR" >/dev/null ||
  fail "building the good image failed"
cat >"$WORK/Dockerfile" <<DOCKERFILE
FROM $IMAGE:$GOOD
USER root
RUN echo 'throw new Error("rehearsal: broken migration")' > apps/api/dist/database/data-source.js
USER node
DOCKERFILE
docker build -q -t "$IMAGE:$BAD" "$WORK" >/dev/null || fail "building the broken image failed"

mkdir -p "$ENV_DIR"
"$DEPLOY_DIR/scripts/init-env.sh" staging >/dev/null || fail "init-env.sh staging failed"

echo "== first deploy ($GOOD)"
"$DEPLOY" staging "$GOOD" || fail "first deploy failed"
[ "$(health_version)" = "$GOOD" ] || fail "/health does not report $GOOD"
grep -qx "IMAGE_TAG=$GOOD" "$ENV_DIR/deployed.env" || fail "deployed.env does not say $GOOD"
jq -e --arg v "$GOOD" '.env == "staging" and .version == $v and (.deployedAt | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z$"))' \
  <"$STATUS_DIR/staging.json" >/dev/null || fail "staging.json is wrong"
[ "$(jq length <"$STATUS_DIR/staging-history.json")" = 1 ] || fail "history should have 1 entry"
[ -z "$(find "$STATUS_DIR" -name '.*' -type f)" ] || fail "a temp file was left in the status directory"
API_ID="$("$COMPOSE" staging ps -q api)"
[ -n "$API_ID" ] || fail "no api container"

echo "== second deploy of the same tag"
"$DEPLOY" staging "$GOOD" || fail "second deploy failed"
[ "$(jq length <"$STATUS_DIR/staging-history.json")" = 2 ] || fail "history should have 2 entries"
[ "$(health_version)" = "$GOOD" ] || fail "/health does not report $GOOD after redeploy"

echo "== deploy with a broken migration ($BAD)"
json_before="$(rehearse_checksum "$STATUS_DIR/staging.json")"
hist_before="$(rehearse_checksum "$STATUS_DIR/staging-history.json")"
API_ID="$("$COMPOSE" staging ps -q api)"
rc=0
"$DEPLOY" staging "$BAD" >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 1 ] || fail "broken deploy exited $rc, expected 1"
[ "$(health_version)" = "$GOOD" ] || fail "/health no longer reports $GOOD"
[ "$("$COMPOSE" staging ps -q api)" = "$API_ID" ] || fail "the running API container was replaced"
grep -qx "IMAGE_TAG=$GOOD" "$ENV_DIR/deployed.env" || fail "deployed.env changed"
[ "$json_before" = "$(rehearse_checksum "$STATUS_DIR/staging.json")" ] || fail "staging.json changed"
[ "$hist_before" = "$(rehearse_checksum "$STATUS_DIR/staging-history.json")" ] || fail "history changed"

echo "== corrupt or empty history starts over"
for content in 'garbage{' ''; do
  printf '%s' "$content" >"$STATUS_DIR/staging-history.json"
  out="$("$DEPLOY" staging "$GOOD" 2>&1)" || fail "deploy with a bad history failed"
  grep -q 'warning:.*starting a new history' <<<"$out" || fail "no warning for a bad history"
  [ "$(jq length <"$STATUS_DIR/staging-history.json")" = 1 ] || fail "history was not restarted with 1 entry"
done
[ -z "$(find "$STATUS_DIR" -name '.*' -type f)" ] || fail "a temp file was left in the status directory"

echo "== host step (sudo stubbed)"
mkdir -p "$WORK/bin" "$STATUS_DIR/../apk"
# printf, not echo: the recorded args start with -n.
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"%s/sudo.log"\n' "$WORK" >"$WORK/bin/sudo"
chmod +x "$WORK/bin/sudo"
echo keep >"$IZI_ROOT/www/apk/marker"
PATH="$WORK/bin:$PATH" env -u IZI_SKIP_HOST "$DEPLOY" staging "$GOOD" >/dev/null 2>&1 || fail "deploy with the host step failed"
cmp -s "$DEPLOY_DIR/www/index.html" "$IZI_ROOT/www/index.html" || fail "www/index.html was not copied"
cmp -s "$DEPLOY_DIR/caddy/izi-crawler.caddy" "$IZI_ROOT/deploy/caddy/izi-crawler.caddy" || fail "the Caddy file was not copied"
[ -x "$IZI_ROOT/deploy/builder/init-keystore.sh" ] || fail "builder/init-keystore.sh was not copied or is not executable"
[ -f "$IZI_ROOT/deploy/scripts/lib.sh" ] || fail "scripts/lib.sh missing next to builder/"
[ ! -e "$IZI_ROOT/deploy/builder/test" ] || fail "deploy/builder/test was copied"
[ ! -e "$IZI_ROOT/deploy/scripts/test" ] || fail "deploy/scripts/test was copied"
[ "$(cat "$IZI_ROOT/www/apk/marker")" = keep ] || fail "www/apk was touched"
[ -f "$STATUS_DIR/staging.json" ] || fail "www/status was touched"
grep -qx -- '-n /usr/local/sbin/izi-caddy-apply' "$WORK/sudo.log" || fail "sudo -n izi-caddy-apply was not called"

echo "== host step failure"
rm -f "$WORK/sudo.log"
rm -rf "${IZI_ROOT:?}/deploy"
: >"$IZI_ROOT/deploy" # mkdir -p of deploy/caddy now fails
rc=0
out="$(PATH="$WORK/bin:$PATH" env -u IZI_SKIP_HOST "$DEPLOY" staging "$GOOD" 2>&1)" || rc=$?
rm -f "$IZI_ROOT/deploy"
[ "$rc" -eq 1 ] || fail "deploy with a failing host step exited $rc, expected 1"
grep -q 'host step (www/Caddy) failed' <<<"$out" || fail "no host step failure message"
[ ! -e "$WORK/sudo.log" ] || fail "sudo was called although the copy failed"

echo "== invalid input changes nothing"
before="$(snapshot)"
expect_exit 2 "injected tag" "$DEPLOY" staging 'main; rm -rf /'
expect_exit 2 "unknown env" "$DEPLOY" prod main
expect_exit 2 "missing tag" "$DEPLOY" staging
expect_exit 2 "env without .env" "$DEPLOY" beta main
[ "$before" = "$(snapshot)" ] || fail "IZI_ROOT changed after invalid input"

echo "== notify-discord.sh without a webhook"
rc=0
DISCORD_WEBHOOK_URL='' "$DEPLOY_DIR/scripts/notify-discord.sh" hello >/dev/null 2>&1 || rc=$?
[ "$rc" -eq 0 ] || fail "notify-discord.sh exited $rc without a webhook"
