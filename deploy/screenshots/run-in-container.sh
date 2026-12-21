#!/usr/bin/env bash
# Usage: run-in-container.sh <net|nonet> <name> <branch-dir|-> <work-dir|-> -- <command...>
# The only place that starts a container with branch code (check-fence.sh starts its own probe containers,
# which get no branch code). Runs <command> in the screenshots image and exits with its exit code.
# `net` joins the izi-screenshots network (internet, nothing of the host); `nonet` has no network.
# <branch-dir> (an absolute path, or - for none) is mounted read-only at /branch, always: branch code never
# writes the checkout (its .git is the host's, see the Screenshots workflow).
# <work-dir> (absolute, must exist) is mounted writable at /work; with - nothing is mounted there and /work
# is the container's own folder, gone with the container. `net` also mounts the npm cache (after giving
# the owner rwx back on it). No secret goes in, and nothing else is ever mounted. Neither path may contain ':' or ',' (they would break the mount
# syntax). The image is never pulled: it is built on the host.
# Env: IZI_ROOT (default /srv/izi-crawler), IZI_DOCKER (default docker; tests use a stub),
# IZI_SCREENSHOTS_IMAGE (tests only; default izi-crawler-screenshots:local).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

DOCKER="${IZI_DOCKER:-docker}"
IMAGE="${IZI_SCREENSHOTS_IMAGE:-izi-crawler-screenshots:local}"

die() {
  echo "error: $*" >&2
  exit 2
}

[ "$#" -ge 5 ] || die "usage: run-in-container.sh <net|nonet> <name> <branch-dir|-> <work-dir> -- <command...>"
mode="$1"
name="$2"
branch_dir="$3"
work_dir="$4"
shift 4

case "$mode" in net | nonet) ;; *) die "mode must be 'net' or 'nonet', got '$mode'" ;; esac
[[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "name must match ^[a-z0-9][a-z0-9-]*\$, got '$name'"
for dir in "$branch_dir" "$work_dir"; do
  case "$dir" in *[:,]*) die "paths must not contain ':' or ',', got '$dir'" ;; esac
done
[ "$branch_dir" = - ] || { [[ "$branch_dir" = /* ]] && [ -d "$branch_dir" ]; } || die "branch dir must be '-' or an existing absolute path, got '$branch_dir'"
[ "$work_dir" = - ] || { [[ "$work_dir" = /* ]] && [ -d "$work_dir" ]; } || die "work dir must be '-' or an existing absolute path, got '$work_dir'"
[ "$1" = -- ] || die "expected -- before the command"
shift
[ "$#" -ge 1 ] || die "no command after --"

args=(run --pull never --rm --init --name "$name" --label izi-screenshots --memory 8g --cpus 6 --pids-limit 4096
  --cap-drop ALL --security-opt no-new-privileges -w /work)
if [ "$mode" = net ]; then
  cache_dir="$IZI_ROOT/screenshots/cache/npm"
  # Branch code writes the cache: an install may have left folders 000 there, which would break the next
  # run's npm ci. Give the owner rwx back first, as clean-work.sh does (chmod -R ignores links inside).
  if [ -d "$cache_dir" ] && [ ! -L "$cache_dir" ]; then chmod -R u+rwX -- "$cache_dir" 2>/dev/null || true; fi
  mkdir -p "$cache_dir"
  args+=(--network izi-screenshots -v "$cache_dir:/cache/npm" -e npm_config_cache=/cache/npm)
else
  args+=(--network none)
fi
if [ "$branch_dir" != - ]; then args+=(-v "$branch_dir:/branch:ro"); fi
if [ "$work_dir" != - ]; then args+=(-v "$work_dir:/work"); fi

# An interrupted run removes its container: killing the docker client alone would leave it running.
# docker runs in the background and the script waits, because bash defers traps while a foreground
# command runs. docker stop first gives the command 5 s after a SIGTERM (the runner allows 7.5 s between
# its SIGINT and its SIGTERM), so shoot-web.mjs can write what it shot; then the container is removed.
pid=
# shellcheck disable=SC2329 # runs from the traps
cleanup() {
  "$DOCKER" stop --time 5 "$name" >/dev/null 2>&1 || true
  "$DOCKER" rm -f "$name" >/dev/null 2>&1 || true
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
}
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

rc=0
"$DOCKER" "${args[@]}" "$IMAGE" "$@" &
pid=$!
wait "$pid" || rc=$?
pid=
exit "$rc"
