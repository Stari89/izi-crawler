#!/usr/bin/env bash
# Helpers shared by the rehearsals, meant to be sourced. Rehearsals use their own Compose project
# prefix and host ports 3100/9100, and must never run on the mini PC.

export REHEARSAL_PREFIX=izi-rehearsal

rehearse_fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# rehearse_guard: refuse to run if a real izi-staging project exists or its host ports are taken.
# Call before creating or tearing down anything.
rehearse_guard() {
  if [ -n "$(docker ps -aq --filter label=com.docker.compose.project=izi-staging)" ]; then
    rehearse_fail "a Compose project izi-staging exists; refusing to run"
  fi
  local port
  for port in 3100 9100; do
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
