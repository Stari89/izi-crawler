#!/usr/bin/env bash
# Usage: run-in-container.sh <net|nonet> <name> <branch-dir|-> <work-dir> -- <command...>
# The one place that starts a screenshots container. Runs <command> in the screenshots image and exits
# with its exit code. `net` joins the izi-screenshots network (internet, nothing of the host);
# `nonet` has no network. <branch-dir> (an absolute path, or - for none) is mounted at /branch and
# <work-dir> (absolute, must exist) at /work. `net` also mounts the npm cache. No secret goes in, and
# nothing else is ever mounted. Neither path may contain ':' or ',' (they would break the mount syntax).
# Env: IZI_BRANCH_READONLY=1 mounts <branch-dir> read-only (for every step that only reads the branch),
# IZI_ROOT (default /srv/izi-crawler), IZI_DOCKER (default docker; tests use a stub),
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
[[ "$work_dir" = /* ]] && [ -d "$work_dir" ] || die "work dir must be an existing absolute path, got '$work_dir'"
case "${IZI_BRANCH_READONLY:-}" in '' | 0) branch_opts="" ;; 1) branch_opts=":ro" ;; *) die "IZI_BRANCH_READONLY must be 1, 0 or unset, got '$IZI_BRANCH_READONLY'" ;; esac
[ "$1" = -- ] || die "expected -- before the command"
shift
[ "$#" -ge 1 ] || die "no command after --"

args=(run --rm --init --name "$name" --label izi-screenshots --memory 8g --cpus 6
  --cap-drop ALL --security-opt no-new-privileges -w /work)
if [ "$mode" = net ]; then
  cache_dir="$IZI_ROOT/screenshots/cache/npm"
  mkdir -p "$cache_dir"
  args+=(--network izi-screenshots -v "$cache_dir:/cache/npm" -e npm_config_cache=/cache/npm)
else
  args+=(--network none)
fi
if [ "$branch_dir" != - ]; then args+=(-v "$branch_dir:/branch$branch_opts"); fi
args+=(-v "$work_dir:/work")

# An interrupted run removes its container: killing the docker client alone would leave it running.
# docker runs in the background and the script waits, because bash defers traps while a foreground
# command runs.
pid=
# shellcheck disable=SC2329 # runs from the traps
cleanup() {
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
