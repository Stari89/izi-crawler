#!/usr/bin/env bash
# Helpers shared by the rehearsals, meant to be sourced. Rehearsals use their own Compose project
# prefix and host ports 3100/9100/8100 (staging) or 3200/9200/8200 (beta), and must never run on the mini PC.

export REHEARSAL_PREFIX=izi-rehearsal

rehearse_fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# rehearse_guard: refuse to run if a real izi-staging or izi-beta project exists or their host ports are taken.
# Call before creating or tearing down anything.
rehearse_guard() {
  local project
  for project in izi-staging izi-beta; do
    if [ -n "$(docker ps -aq --filter "label=com.docker.compose.project=$project")" ]; then
      rehearse_fail "a Compose project $project exists; refusing to run"
    fi
  done
  local port
  for port in 3100 9100 8100 3200 9200 8200; do
    if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
      rehearse_fail "port $port is already in use; refusing to run"
    fi
  done
}

# rehearse_purge <env_dir>: containers write files owned by other users into data/; let a container
# remove them so the temp directory can be deleted afterwards.
rehearse_purge() {
  if [ -d "$1/data" ]; then
    MSYS_NO_PATHCONV=1 docker run --rm -v "$1/data:/data" --entrypoint sh \
      postgis/postgis:18-3.7 -c 'rm -rf /data/postgres /data/garage' >/dev/null 2>&1
  fi
  return 0
}

rehearse_checksum() { sha256sum "$1" | cut -d' ' -f1; }

WEB_IMAGE=ghcr.io/stari89/izi-crawler-web

# rehearse_web_image <tag>: builds $WEB_IMAGE:<tag> from $WEB_IMAGE:rehearsal with /srv/version.json
# saying <tag>, so a deploy of <tag> finds a web that reports it. Fails if :rehearsal is missing.
rehearse_web_image() {
  local tag="$1" ctx rc=0
  docker image inspect "$WEB_IMAGE:rehearsal" >/dev/null 2>&1 ||
    rehearse_fail "$WEB_IMAGE:rehearsal is missing; build it first: docker build -f apps/mobile/Dockerfile --build-arg APP_VERSION=rehearsal -t $WEB_IMAGE:rehearsal ."
  ctx="$(mktemp -d)"
  printf '{"version":"%s"}' "$tag" >"$ctx/version.json"
  printf 'FROM %s:rehearsal\nCOPY version.json /srv/version.json\n' "$WEB_IMAGE" >"$ctx/Dockerfile"
  docker build -q -t "$WEB_IMAGE:$tag" "$ctx" >/dev/null || rc=$?
  rm -rf "$ctx"
  [ "$rc" -eq 0 ] || rehearse_fail "building $WEB_IMAGE:$tag failed"
}
