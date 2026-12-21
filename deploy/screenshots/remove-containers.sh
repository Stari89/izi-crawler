#!/usr/bin/env bash
# Usage: remove-containers.sh
# Removes every container labelled izi-screenshots and waits until none is left. After a timeout or a cancel
# the daemon may still be removing one, and `docker rm -f` then fails ("removal ... is already in progress"):
# that is no failure here. It lists, removes and lists again, for up to IZI_REMOVE_WAIT seconds (default 30).
# Exits 0 when none is left; 1 when listing fails or a container is still there at the end (naming it and
# docker's last answer); 2 on a bad argument or IZI_REMOVE_WAIT.
set -euo pipefail

docker_bin="${IZI_DOCKER:-docker}"
wait_s="${IZI_REMOVE_WAIT:-30}"

if [ "$#" -ne 0 ]; then
  echo "usage: remove-containers.sh" >&2
  exit 2
fi
if ! [[ "$wait_s" =~ ^[0-9]+$ ]]; then
  echo "error: IZI_REMOVE_WAIT must be a whole number of seconds" >&2
  exit 2
fi

deadline=$((SECONDS + wait_s))
said=''
while :; do
  # Its own command: a docker ps that fails stops the script.
  ids="$("$docker_bin" ps -aq --filter label=izi-screenshots)"
  [ -n "$ids" ] || exit 0
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "error: containers still there after ${wait_s} s: $(tr '\n' ' ' <<<"$ids")" >&2
    [ -z "$said" ] || echo "docker said: $said" >&2
    exit 1
  fi
  # shellcheck disable=SC2086 # one id per word
  said="$("$docker_bin" rm -f $ids 2>&1 >/dev/null)" || true
  sleep 1
done
