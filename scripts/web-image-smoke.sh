#!/usr/bin/env bash
# Smoke test for the web image: usage scripts/web-image-smoke.sh <image> [expected-version]
# Runs the image on 127.0.0.1:8098 (the smoke test's port, which the local API's CORS_ORIGINS
# allows) and checks health, the user, version.json, the caching headers, the single-page
# fallback, that no environment is baked into the files, the browser smoke test and the shutdown
# time. Needs the local API running (npm run dev:infra, npm run db:migrate, npm run dev:api).
set -euo pipefail

image="${1:?usage: scripts/web-image-smoke.sh <image> [expected-version]}"
expected_version="${2:-${EXPECTED_VERSION:-smoke}}"
cd "$(dirname "$0")/.."

port=8098
# curl talks to the address the container is bound to; the browser test uses localhost, the origin
# the API's CORS list allows.
base="http://127.0.0.1:$port"
page_base="http://localhost:$port"
name="izi-web-smoke-$$-$(date +%s)"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  if docker inspect "$name" >/dev/null 2>&1; then
    echo "--- web container logs ---" >&2
    docker logs "$name" >&2 || true
  fi
  exit 1
}

# The headers of a GET, lower-cased names, without carriage returns.
headers_of() {
  curl -sS -o /dev/null -D - "$base$1" | tr -d '\r' | tr '[:upper:]' '[:lower:]'
}

# The value of one header (name in lower case) from headers_of's output.
header_value() {
  printf '%s\n' "$1" | sed -n "s/^$2: *//p" | head -n 1
}

# Fails unless a GET of the path carries each isolation header exactly once, with exactly the
# value (header names are matched without regard to case, values are compared as sent).
check_isolation() {
  local path=$1 raw name want lines value
  raw=$(curl -sS -o /dev/null -D - "$base$path" | tr -d '\r') || fail "could not fetch $path"
  for pair in "Cross-Origin-Opener-Policy=same-origin" "Cross-Origin-Embedder-Policy=require-corp"; do
    name=${pair%%=*}
    want=${pair#*=}
    lines=$(printf '%s\n' "$raw" | grep -i "^$name:" || true)
    [ -n "$lines" ] || fail "$path has no $name"
    [ "$(printf '%s\n' "$lines" | wc -l)" -eq 1 ] || fail "$path has $name more than once"
    value=${lines#*:}
    value=${value# }
    echo "$path $name: $value"
    [ "$value" = "$want" ] || fail "$path has $name \"$value\", not $want"
  done
}

echo "== Starting the web"
docker run -d --name "$name" -p "127.0.0.1:$port:8080" "$image" >/dev/null \
  || fail "the container did not start"
health=""
for _ in $(seq 1 30); do
  health=$(docker inspect -f '{{.State.Health.Status}}' "$name" 2>/dev/null || true)
  [ "$health" = healthy ] && break
  sleep 1
done
echo "health=$health"
[ "$health" = healthy ] || fail "the container was not healthy within 30 s"

echo "== Checking the user"
uid=$(docker exec "$name" id -u) || fail "id -u in the container failed"
echo "uid=$uid"
[ "$uid" != 0 ] || fail "container runs as root"

echo "== Checking version.json"
version=$(curl -fsS "$base/version.json" | jq -r .version) || fail "/version.json did not answer with JSON"
echo "version=$version"
[ "$version" = "$expected_version" ] || fail "version is \"$version\", not \"$expected_version\""

echo "== Checking the headers"
for path in / /version.json; do
  h=$(headers_of "$path") || fail "could not fetch $path"
  cache=$(header_value "$h" cache-control)
  echo "$path Cache-Control: $cache"
  [ "$cache" = no-store ] || fail "$path has Cache-Control \"$cache\", not no-store"
  [ -z "$(header_value "$h" x-robots-tag)" ] || fail "$path has an X-Robots-Tag (the host adds it)"
  check_isolation "$path"
done
bundle=$(curl -fsS "$base/" | grep -o '/_expo/static/js/web/[^"]*\.js' | head -n 1 || true)
[ -n "$bundle" ] || fail "index.html names no /_expo/static/js/web/*.js bundle"
h=$(headers_of "$bundle") || fail "could not fetch $bundle"
cache=$(header_value "$h" cache-control)
echo "$bundle Cache-Control: $cache"
case "$cache" in *immutable*) ;; *) fail "$bundle has Cache-Control \"$cache\", without immutable" ;; esac
[ -z "$(header_value "$h" x-robots-tag)" ] || fail "$bundle has an X-Robots-Tag (the host adds it)"
check_isolation "$bundle"

# The page of a deep route (the single-page fallback), the WebAssembly file and a 404 (the path that
# needed its own lines in the Caddyfile's error handling) carry them too.
check_isolation /crawl/friday-night/map
wasm=$(MSYS_NO_PATHCONV=1 docker exec "$name" find /srv -name '*.wasm' | head -n 1)
[ -n "$wasm" ] || fail "the files hold no .wasm file"
check_isolation "${wasm#/srv}"
check_isolation /_expo/static/js/web/missing.js

echo "== Checking the fallback"
read -r status type < <(curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' "$base/crawl/friday-night/map")
echo "/crawl/friday-night/map -> $status $type"
[ "$status" = 200 ] || fail "/crawl/friday-night/map returned $status, not 200"
case "$type" in text/html*) ;; *) fail "/crawl/friday-night/map is \"$type\", not text/html" ;; esac
status=$(curl -sS -o /dev/null -w '%{http_code}' "$base/_expo/static/js/web/missing.js")
echo "/_expo/static/js/web/missing.js -> $status"
[ "$status" = 404 ] || fail "a missing bundle file returned $status, not 404"

echo "== Checking that no environment is in the files"
title=$(curl -fsS "$base/" | grep -o '<title>[^<]*</title>' | head -n 1 || true)
echo "title: $title"
[ "$title" = '<title>Izi Crawler</title>' ] || fail "the page's title is \"$title\", not \"Izi Crawler\""
# An environment's address, a native variant's name or id, or the development variant (the app
# config is embedded in the bundle as an escaped JSON string, hence the optional backslashes).
env_patterns=(
  -e 'izi-crawler\.dko\.si'
  -e 'Izi Crawler (Dev|Staging|Beta)'
  -e 'izicrawler\.(dev|staging|beta)'
  -e 'variant\\?":\\?"development'
)
# MSYS_NO_PATHCONV keeps Git Bash from rewriting the container path; Linux ignores it.
# grep exits 1 when nothing is found, which is the pass; 0 is a find and anything else an error.
rc=0
found=$(MSYS_NO_PATHCONV=1 docker exec "$name" grep -rlE "${env_patterns[@]}" /srv) || rc=$?
if [ "$rc" = 0 ]; then
  matches=$(MSYS_NO_PATHCONV=1 docker exec "$name" grep -rhoE "${env_patterns[@]}" /srv | sort -u | tr '\n' ';' || true)
  fail "the files name an environment or a native variant ($matches) in: $(echo "$found" | tr '\n' ' ')"
fi
[ "$rc" = 1 ] || fail "grep in the container exited $rc"

echo "== Checking that no fixture is in the files"
# The fixtures are only in builds made with EXPO_PUBLIC_FIXTURES=1; the image is not one.
# grep exits 1 when nothing is found, which is the pass.
# A positive control first: the same grep must find a string that is certainly there (the version).
control=$(MSYS_NO_PATHCONV=1 docker exec "$name" grep -rlF "$expected_version" /srv/version.json) \
  || fail "the control grep did not find the version in /srv/version.json: grep cannot see the files"
echo "control: found the version in $control"
rc=0
found=$(MSYS_NO_PATHCONV=1 docker exec "$name" grep -rl izi-fixture-marker /srv) || rc=$?
[ "$rc" != 0 ] || fail "the files hold a fixture (izi-fixture-marker) in: $(echo "$found" | tr '\n' ' ')"
[ "$rc" = 1 ] || fail "grep in the container exited $rc"

echo "== Checking that the tests' fake server is not in the files"
rc=0
found=$(MSYS_NO_PATHCONV=1 docker exec "$name" grep -rl izi-fake-server-marker /srv) || rc=$?
[ "$rc" != 0 ] || fail "the files hold the fake server (izi-fake-server-marker) in: $(echo "$found" | tr '\n' ' ')"
[ "$rc" = 1 ] || fail "grep in the container exited $rc"

echo "== Running the browser smoke test"
(cd apps/mobile && WEB_BASE_URL="$page_base" EXPECTED_WEB_VERSION="$expected_version" npx playwright test) \
  || fail "the browser smoke test failed"

echo "== Stopping"
start=$(date +%s)
docker stop "$name" >/dev/null
elapsed=$(( $(date +%s) - start ))
echo "docker stop took ${elapsed}s"
[ "$elapsed" -le 10 ] || fail "docker stop took more than 10 s"

echo "OK"
