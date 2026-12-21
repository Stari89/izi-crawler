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

# Fails unless the response's headers (headers_of's output) carry the two isolation headers, exactly.
check_isolation() {
  local opener embedder
  opener=$(header_value "$2" cross-origin-opener-policy)
  embedder=$(header_value "$2" cross-origin-embedder-policy)
  echo "$1 Cross-Origin-Opener-Policy: $opener, Cross-Origin-Embedder-Policy: $embedder"
  [ "$opener" = same-origin ] || fail "$1 has Cross-Origin-Opener-Policy \"$opener\", not same-origin"
  [ "$embedder" = require-corp ] || fail "$1 has Cross-Origin-Embedder-Policy \"$embedder\", not require-corp"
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
  check_isolation "$path" "$h"
done
bundle=$(curl -fsS "$base/" | grep -o '/_expo/static/js/web/[^"]*\.js' | head -n 1 || true)
[ -n "$bundle" ] || fail "index.html names no /_expo/static/js/web/*.js bundle"
h=$(headers_of "$bundle") || fail "could not fetch $bundle"
cache=$(header_value "$h" cache-control)
echo "$bundle Cache-Control: $cache"
case "$cache" in *immutable*) ;; *) fail "$bundle has Cache-Control \"$cache\", without immutable" ;; esac
[ -z "$(header_value "$h" x-robots-tag)" ] || fail "$bundle has an X-Robots-Tag (the host adds it)"
check_isolation "$bundle" "$h"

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
rc=0
found=$(MSYS_NO_PATHCONV=1 docker exec "$name" grep -rl izi-fixture-marker /srv) || rc=$?
[ "$rc" != 0 ] || fail "the files hold a fixture (izi-fixture-marker) in: $(echo "$found" | tr '\n' ' ')"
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
