#!/usr/bin/env bash
# Smoke test for the API image: usage scripts/image-smoke.sh <image> [expected-version]
# Starts the dev infra, runs the image's migrations and the API against it, and checks /health,
# the user and the shutdown time. Settings come from the root .env, which is passed to the
# containers by variable name only (never mounted, never printed).
set -euo pipefail

image="${1:?usage: scripts/image-smoke.sh <image> [expected-version]}"
expected_version="${2:-${EXPECTED_VERSION:-smoke}}"
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No .env: run 'npm run dev:setup' first" >&2; exit 1; }

# Containers join the dev compose network and reach the services by name. Ports published on
# 127.0.0.1 are not reachable through host-gateway on Linux.
network=izi-crawler-dev_default
suffix="$$-$(date +%s)"
migrate_name="izi-smoke-migrate-$suffix"
api_name="izi-smoke-api-$suffix"

cleanup() {
  docker rm -f "$migrate_name" "$api_name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  if docker inspect "$api_name" >/dev/null 2>&1; then
    echo "--- API container logs ---" >&2
    docker logs "$api_name" >&2 || true
  fi
  exit 1
}

set -a
# shellcheck disable=SC1091
. ./.env
set +a

echo "== Starting dev infra"
docker compose -f docker-compose.dev.yml up -d --wait

# Values named without "=" are read from this script's environment by docker.
# APP_VERSION is deliberately not passed: the image's own value is under test.
env_args=(
  -e DB_PORT -e DB_USERNAME -e DB_PASSWORD -e DB_NAME
  -e S3_REGION -e S3_BUCKET -e S3_ACCESS_KEY -e S3_SECRET_KEY -e AUTH_TOKEN_SECRET
  -e DB_HOST=postgres -e S3_ENDPOINT=http://garage:3900 -e PORT=3000
)

echo "== Running migrations"
docker run --name "$migrate_name" --network "$network" "${env_args[@]}" "$image" \
  npm run migration:run:dist -w @izi-crawler/api || fail "migrations exited non-zero"

echo "== Starting the API"
docker run -d --name "$api_name" --network "$network" "${env_args[@]}" "$image" >/dev/null

# Fetch /health from inside the container (the slim image has no curl).
probe='fetch("http://127.0.0.1:3000/health").then(async r=>{console.log(r.status+" "+await r.text())}).catch(()=>process.exit(1))'
body=""
for _ in $(seq 1 30); do
  if out=$(docker exec "$api_name" node -e "$probe" 2>/dev/null); then
    body="$out"
    [ "${body%% *}" = 200 ] && break
  fi
  sleep 1
done
echo "GET /health -> $body"
[ "${body%% *}" = 200 ] || fail "/health did not return 200 within 30 s"
case "$body" in *"\"version\":\"$expected_version\""*) ;; *) fail "version is not \"$expected_version\"" ;; esac
case "$body" in *'"database":"up"'*) ;; *) fail "database check is not up" ;; esac
case "$body" in *'"storage":"up"'*) ;; *) fail "storage check is not up" ;; esac

echo "== Checking the user"
uid=$(docker exec "$api_name" id -u)
echo "uid=$uid"
[ "$uid" != 0 ] || fail "container runs as root"

echo "== Stopping"
start=$(date +%s)
docker stop "$api_name" >/dev/null
elapsed=$(( $(date +%s) - start ))
echo "docker stop took ${elapsed}s"
[ "$elapsed" -le 10 ] || fail "docker stop took more than 10 s"

echo "OK"
