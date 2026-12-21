#!/usr/bin/env bash
# Rehearses deploy.sh in a temp IZI_ROOT with locally built images (no registry, no host step).
# Needs: docker, curl, openssl, jq. Run from anywhere (Linux CI, dev PC with Git Bash).
# Builds the API image twice from the repo: a good one (sha-aaaaaaa) and a broken one (sha-bbbbbbb,
# the good image reporting sha-bbbbbbb with a data-source that throws, so its migration fails), and web images for both tags
# from ghcr.io/stari89/izi-crawler-web:rehearsal (build that first, see rehearse-stack.sh).
#
# Uses its own Compose project (izi-rehearsal-staging) and host ports 3100/9100/8100; refuses to start if a
# real izi-staging project or those ports exist, but still: do not run it on the mini PC.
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
NO_WEB=sha-ddddddd    # an API image with no web image
OTHER_WEB=sha-ccccccc # a web image that reports $GOOD
URL=http://127.0.0.1:3100/health
WEB_URL=http://127.0.0.1:8100/version.json

rehearse_guard

IZI_ROOT="$(mktemp -d)"
WORK="$(mktemp -d)"
export IZI_ROOT
ENV_DIR="$IZI_ROOT/staging"
STATUS_DIR="$IZI_ROOT/www/status"
DEPLOY="$DEPLOY_DIR/scripts/deploy.sh"
COMPOSE="$DEPLOY_DIR/scripts/compose.sh"

made_node_modules=0
cleanup() {
  local code=$?
  set +e
  if [ -f "$ENV_DIR/compose.yml" ] && [ -f "$ENV_DIR/.env" ]; then
    # down interpolates the whole file; the .env may lack the newer keys at this point, so pass them too
    # (the secret as a dummy made here, never a literal).
    IMAGE_TAG="$GOOD" API_HOST_PORT=3100 WEB_HOST_PORT=8100 CORS_ORIGINS='' AUTH_TOKEN_SECRET="$(printf 'x%.0s' $(seq 1 32))" "$COMPOSE" staging down -v --remove-orphans >/dev/null 2>&1
  fi
  rehearse_purge "$ENV_DIR"
  rm -rf "$IZI_ROOT" "$WORK" 2>/dev/null
  if [ "$made_node_modules" -eq 1 ]; then rmdir "$DEPLOY_DIR/screenshots/node_modules"; fi
  docker rmi "$IMAGE:$GOOD" "$IMAGE:$BAD" "$IMAGE:$NO_WEB" "$IMAGE:$OTHER_WEB" "$IMAGE:main" >/dev/null 2>&1
  docker rmi "$WEB_IMAGE:$GOOD" "$WEB_IMAGE:$BAD" "$WEB_IMAGE:$OTHER_WEB" "$WEB_IMAGE:main" >/dev/null 2>&1
  if [ "$code" -eq 0 ]; then echo "PASS"; else echo "rehearsal failed (exit $code)" >&2; fi
  exit "$code"
}
trap cleanup EXIT

# Listing with checksums of everything except data/ (databases change while they run).
snapshot() {
  (cd "$IZI_ROOT" && find . -path '*/data' -prune -o -type f -print0 | sort -z | xargs -0 sha256sum)
}

health_version() { curl -sS --max-time 10 "$URL" | jq -r .version; }
web_version() { curl -sS --max-time 10 "$WEB_URL" | jq -r .version; }
container_ids() { printf '%s %s\n' "$("$COMPOSE" staging ps -q api)" "$("$COMPOSE" staging ps -q web)"; }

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
ENV APP_VERSION=$BAD
DOCKERFILE
docker build -q -t "$IMAGE:$BAD" "$WORK" >/dev/null || fail "building the broken image failed"
rehearse_web_image "$GOOD"
rehearse_web_image "$BAD"

mkdir -p "$ENV_DIR"
"$DEPLOY_DIR/scripts/init-env.sh" staging >/dev/null || fail "init-env.sh staging failed"

echo "== first deploy ($GOOD)"
"$DEPLOY" staging "$GOOD" || fail "first deploy failed"
[ "$(health_version)" = "$GOOD" ] || fail "/health does not report $GOOD"
printf 'IMAGE_TAG=%s\nWEB_IMAGE_TAG=%s\n' "$GOOD" "$GOOD" | cmp -s - "$ENV_DIR/deployed.env" ||
  fail "deployed.env is not exactly IMAGE_TAG=$GOOD and WEB_IMAGE_TAG=$GOOD"
jq -e --arg v "$GOOD" '.env == "staging" and .version == $v and .webVersion == $v and (.deployedAt | test("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z$"))' \
  <"$STATUS_DIR/staging.json" >/dev/null || fail "staging.json is wrong"
[ "$(jq length <"$STATUS_DIR/staging-history.json")" = 1 ] || fail "history should have 1 entry"
jq -e --arg v "$GOOD" '.[0].version == $v and .[0].webVersion == $v' <"$STATUS_DIR/staging-history.json" >/dev/null ||
  fail "the history entry does not carry webVersion $GOOD"
[ "$(web_version)" = "$GOOD" ] || fail "/version.json does not report $GOOD"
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
WEB_ID="$("$COMPOSE" staging ps -q web)"
[ -n "$WEB_ID" ] || fail "no web container"
rc=0
out="$("$DEPLOY" staging "$BAD" 2>&1)" || rc=$?
[ "$rc" -eq 1 ] || fail "broken deploy exited $rc, expected 1"
grep -q 'migration failed; the running API is untouched' <<<"$out" || fail "the broken deploy did not fail at the migration: $out"
[ "$(health_version)" = "$GOOD" ] || fail "/health no longer reports $GOOD"
[ "$("$COMPOSE" staging ps -q api)" = "$API_ID" ] || fail "the running API container was replaced"
[ "$("$COMPOSE" staging ps -q web)" = "$WEB_ID" ] || fail "the running web container was replaced"
grep -qx "IMAGE_TAG=$GOOD" "$ENV_DIR/deployed.env" || fail "deployed.env changed"
[ "$json_before" = "$(rehearse_checksum "$STATUS_DIR/staging.json")" ] || fail "staging.json changed"
[ "$hist_before" = "$(rehearse_checksum "$STATUS_DIR/staging-history.json")" ] || fail "history changed"

echo "== missing web image"
docker tag "$IMAGE:$GOOD" "$IMAGE:$NO_WEB" || fail "tagging $NO_WEB failed"
before="$(snapshot)"
ids_before="$(container_ids)"
rc=0
out="$("$DEPLOY" staging "$NO_WEB" 2>&1)" || rc=$?
[ "$rc" -eq 2 ] || fail "deploy without a web image exited $rc, expected 2"
grep -qF "izi-crawler-web:$NO_WEB" <<<"$out" || fail "the message does not name izi-crawler-web:$NO_WEB: $out"
[ "$before" = "$(snapshot)" ] || fail "IZI_ROOT changed although the web image is missing"
[ "$ids_before" = "$(container_ids)" ] || fail "a container was replaced although the web image is missing"

# not_same_build <label> <tag>: deploy.sh must refuse <tag> as a mismatched pair before anything starts:
# exit 1, the message, the same containers, /health still $GOOD, nothing recorded.
not_same_build() {
  local label="$1" tag="$2" rc=0 out ids env_sum json_sum hist_sum
  ids="$(container_ids)"
  env_sum="$(rehearse_checksum "$ENV_DIR/deployed.env")"
  json_sum="$(rehearse_checksum "$STATUS_DIR/staging.json")"
  hist_sum="$(rehearse_checksum "$STATUS_DIR/staging-history.json")"
  out="$("$DEPLOY" staging "$tag" 2>&1)" || rc=$?
  [ "$rc" -eq 1 ] || fail "$label exited $rc, expected 1"
  grep -qF "of $tag are not the same build; CI may still be pushing one of them, retry when both image jobs are green" <<<"$out" ||
    fail "$label: no message about the mismatched pair: $out"
  [ "$ids" = "$(container_ids)" ] || fail "$label replaced a container"
  [ "$(health_version)" = "$GOOD" ] || fail "$label: /health no longer reports $GOOD"
  [ "$env_sum" = "$(rehearse_checksum "$ENV_DIR/deployed.env")" ] || fail "$label changed deployed.env"
  [ "$json_sum" = "$(rehearse_checksum "$STATUS_DIR/staging.json")" ] || fail "$label changed staging.json"
  [ "$hist_sum" = "$(rehearse_checksum "$STATUS_DIR/staging-history.json")" ] || fail "$label changed the history"
}

echo "== web that reports another version"
cat >"$WORK/Dockerfile" <<DOCKERFILE
FROM $IMAGE:$GOOD
ENV APP_VERSION=$OTHER_WEB
DOCKERFILE
docker build -q -t "$IMAGE:$OTHER_WEB" "$WORK" >/dev/null || fail "building $IMAGE:$OTHER_WEB failed"
docker tag "$WEB_IMAGE:$GOOD" "$WEB_IMAGE:$OTHER_WEB" || fail "tagging the web image $OTHER_WEB failed"
not_same_build "deploy with a web at another version" "$OTHER_WEB"

echo "== main whose API and web are different commits"
docker tag "$IMAGE:$GOOD" "$IMAGE:main" || fail "tagging the API image main failed"
docker tag "$WEB_IMAGE:$BAD" "$WEB_IMAGE:main" || fail "tagging the web image main failed"
not_same_build "deploy of main with mismatched images" main

echo "== .env without the new keys"
envf="$ENV_DIR/.env"
grep -vE '^(WEB_HOST_PORT|CORS_ORIGINS|AUTH_TOKEN_SECRET)=' "$envf" >"$WORK/env.stripped"
# Rewritten in place (same file, same mode), and without its final newline.
printf '%s' "$(cat "$WORK/env.stripped")" >"$envf"
out="$("$DEPLOY" staging "$GOOD" 2>&1)" || fail "deploy with an old .env failed: $out"
grep -qx 'WEB_HOST_PORT=8100' "$envf" || fail "WEB_HOST_PORT=8100 was not added"
grep -qx 'CORS_ORIGINS=https://staging.izi-crawler.dko.si' "$envf" || fail "CORS_ORIGINS was not added"
grep -qE '^AUTH_TOKEN_SECRET=[0-9a-f]{64}$' "$envf" || fail "AUTH_TOKEN_SECRET was not added as 64 hex characters"
grep -vE '^(WEB_HOST_PORT|CORS_ORIGINS|AUTH_TOKEN_SECRET)=' "$envf" | cmp -s - "$WORK/env.stripped" ||
  fail "the other lines of .env changed"
grep -q "added WEB_HOST_PORT to $envf" <<<"$out" || fail "no log line for WEB_HOST_PORT"
grep -q "added AUTH_TOKEN_SECRET to $envf" <<<"$out" || fail "no log line for AUTH_TOKEN_SECRET"
auth_secret="$(grep -E '^AUTH_TOKEN_SECRET=' "$envf" | cut -d= -f2-)"
if grep -qF -- "$auth_secret" <<<"$out"; then fail "the deploy printed the generated AUTH_TOKEN_SECRET"; fi
auth_line="$(grep -E '^AUTH_TOKEN_SECRET=' "$envf")"
secret="$(grep -E '^DB_PASSWORD=' "$envf" | cut -d= -f2-)"
if grep -qF -- "$secret" <<<"$out"; then fail "the deploy printed a secret"; fi
rm -f "$WORK/env.stripped"
case "$(uname -s)" in
  MINGW* | MSYS*) echo "skip: .env mode check (NTFS cannot hold mode 600)" ;;
  *) [ "$(stat -c %a "$envf")" = 600 ] || fail ".env mode is $(stat -c %a "$envf"), expected 600" ;;
esac
[ "$(web_version)" = "$GOOD" ] || fail "/version.json does not report $GOOD after the keys were added"
env_sum="$(rehearse_checksum "$envf")"
"$DEPLOY" staging "$GOOD" >/dev/null 2>&1 || fail "deploy with a complete .env failed"
[ "$env_sum" = "$(rehearse_checksum "$envf")" ] || fail "a deploy changed a complete .env"
[ "$auth_line" = "$(grep -E '^AUTH_TOKEN_SECRET=' "$envf")" ] || fail "a second deploy changed AUTH_TOKEN_SECRET"

echo "== malformed WEB_HOST_PORT"
cp "$envf" "$WORK/env.good"
{ grep -v '^WEB_HOST_PORT=' "$WORK/env.good"; echo 'WEB_HOST_PORT=abc'; } >"$WORK/env.bad"
cat "$WORK/env.bad" >"$envf"
before="$(snapshot)"
expect_exit 2 "malformed WEB_HOST_PORT" "$DEPLOY" staging "$GOOD"
[ "$before" = "$(snapshot)" ] || fail "IZI_ROOT changed with a malformed WEB_HOST_PORT"
cat "$WORK/env.good" >"$envf"

echo "== missing API_HOST_PORT"
grep -v '^API_HOST_PORT=' "$WORK/env.good" >"$envf"
before="$(snapshot)"
rc=0
out="$("$DEPLOY" staging "$GOOD" 2>&1)" || rc=$?
after="$(snapshot)"
# Restored before the checks: the cleanup's Compose down needs API_HOST_PORT.
cat "$WORK/env.good" >"$envf"
rm -f "$WORK/env.good" "$WORK/env.bad"
[ "$rc" -eq 2 ] || fail "deploy without API_HOST_PORT exited $rc, expected 2"
grep -q 'API_HOST_PORT is missing or invalid' <<<"$out" || fail "no message about API_HOST_PORT: $out"
[ "$before" = "$after" ] || fail "IZI_ROOT changed without API_HOST_PORT"

echo "== registry check (docker stubbed)"
# The stub records manifest checks (failing for refs listed in $WORK/missing) and pulls; the rest goes to docker.
REAL_DOCKER="$(command -v docker)"
mkdir -p "$WORK/stub"
cat >"$WORK/stub/docker" <<STUB
#!/usr/bin/env bash
if [ "\$1" = manifest ] && [ "\$2" = inspect ]; then
  printf 'manifest inspect %s\n' "\$3" >>"$WORK/docker.log"
  if grep -qxF -- "\$3" "$WORK/missing"; then echo 'manifest unknown' >&2; exit 1; fi
  exit 0
fi
if [ "\$1" = compose ]; then
  for arg in "\$@"; do
    if [ "\$arg" = pull ]; then printf 'compose pull\n' >>"$WORK/docker.log"; exit 0; fi
  done
fi
exec "$REAL_DOCKER" "\$@"
STUB
chmod +x "$WORK/stub/docker"
: >"$WORK/missing"
env -u IZI_SKIP_PULL PATH="$WORK/stub:$PATH" "$DEPLOY" staging "$GOOD" >/dev/null 2>&1 ||
  fail "deploy with the registry check failed"
grep -qx "manifest inspect $IMAGE:$GOOD" "$WORK/docker.log" || fail "the API image was not checked in the registry"
grep -qx "manifest inspect $WEB_IMAGE:$GOOD" "$WORK/docker.log" || fail "the web image was not checked in the registry"
grep -qx 'compose pull' "$WORK/docker.log" || fail "nothing was pulled"
rm -f "$WORK/docker.log"
echo "$WEB_IMAGE:$GOOD" >"$WORK/missing"
before="$(snapshot)"
rc=0
out="$(env -u IZI_SKIP_PULL PATH="$WORK/stub:$PATH" "$DEPLOY" staging "$GOOD" 2>&1)" || rc=$?
[ "$rc" -eq 2 ] || fail "deploy with a web image missing from the registry exited $rc, expected 2"
grep -qF "izi-crawler-web:$GOOD" <<<"$out" || fail "the message does not name the missing web image: $out"
if grep -qx 'compose pull' "$WORK/docker.log"; then fail "pulled although the web image is missing"; fi
[ "$before" = "$(snapshot)" ] || fail "IZI_ROOT changed although the web image is missing from the registry"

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
# A checkout where npm ci ran in deploy/screenshots has node_modules there; CI's has not, so make one.
if [ ! -e "$DEPLOY_DIR/screenshots/node_modules" ]; then
  mkdir "$DEPLOY_DIR/screenshots/node_modules"
  made_node_modules=1
fi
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
[ -x "$IZI_ROOT/deploy/screenshots/check-fence.sh" ] || fail "screenshots/check-fence.sh was not copied or is not executable"
[ -f "$IZI_ROOT/deploy/screenshots/lib.sh" ] || fail "screenshots/lib.sh was not copied"
[ ! -e "$IZI_ROOT/deploy/screenshots/test" ] || fail "deploy/screenshots/test was copied"
[ ! -e "$IZI_ROOT/deploy/screenshots/node_modules" ] || fail "deploy/screenshots/node_modules was copied"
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
