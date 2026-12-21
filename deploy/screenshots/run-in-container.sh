#!/usr/bin/env bash
# Usage: run-in-container.sh <net|nonet|fetch|emulator> <name> <branch-dir|-> <work-dir|-> -- <command...>
# The only place that starts a container with branch code (check-fence.sh starts its own probe containers,
# which get no branch code). Runs <command> and exits with its exit code. The mode alone picks the image.
# <branch-dir> (an absolute path, or - for none) is mounted read-only at /branch, always and in every mode:
# branch code never writes the checkout (its .git is the host's, see the Screenshots workflow).
# <work-dir> (absolute, must exist) is mounted writable at /work; with - nothing is mounted there and /work
# is the container's own folder, gone with the container. Neither path may contain ':' or ',' (they would
# break the mount syntax). No secret goes in. The images are never pulled: they are built on the host.
# The modes, and what each adds to those two mounts (nothing else is ever mounted):
#   net       screenshots image, the izi-screenshots network (internet, nothing of the host); mounts the npm
#             cache (after giving the owner rwx back on it) and sets npm_config_cache.
#   nonet     screenshots image, no network.
#   fetch     screenshots image, the izi-screenshots network; runs only `node /tools/fetch-expo-go.mjs ...`
#             (main's tool, the only writer of the Expo Go cache) and mounts that cache writable.
#   emulator  the Android image, no network, /dev/kvm with its group, larger limits (20 GB, up to 12 CPUs);
#             mounts the Expo Go cache read-only.
# The Expo Go cache is $IZI_ROOT/screenshots/cache/expo-go, created if missing and refused when it is a link.
# Env: IZI_ROOT (default /srv/izi-crawler), IZI_DOCKER (default docker; tests use a stub),
# IZI_SCREENSHOTS_IMAGE (tests only; default izi-crawler-screenshots:local; not used by emulator),
# IZI_KVM_DEVICE (tests only; default /dev/kvm).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

DOCKER="${IZI_DOCKER:-docker}"
IMAGE="${IZI_SCREENSHOTS_IMAGE:-izi-crawler-screenshots:local}"
ANDROID_IMAGE=izi-crawler-screenshots-android:local
KVM="${IZI_KVM_DEVICE:-/dev/kvm}"

die() {
  echo "error: $*" >&2
  exit 2
}

[ "$#" -ge 5 ] || die "usage: run-in-container.sh <net|nonet|fetch|emulator> <name> <branch-dir|-> <work-dir|-> -- <command...>"
mode="$1"
name="$2"
branch_dir="$3"
work_dir="$4"
shift 4

case "$mode" in net | nonet | fetch | emulator) ;; *) die "mode must be 'net', 'nonet', 'fetch' or 'emulator', got '$mode'" ;; esac
[[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "name must match ^[a-z0-9][a-z0-9-]*\$, got '$name'"
for dir in "$branch_dir" "$work_dir"; do
  case "$dir" in *[:,]*) die "paths must not contain ':' or ',', got '$dir'" ;; esac
done
[ "$branch_dir" = - ] || { [[ "$branch_dir" = /* ]] && [ -d "$branch_dir" ]; } || die "branch dir must be '-' or an existing absolute path, got '$branch_dir'"
[ "$work_dir" = - ] || { [[ "$work_dir" = /* ]] && [ -d "$work_dir" ]; } || die "work dir must be '-' or an existing absolute path, got '$work_dir'"
[ "$1" = -- ] || die "expected -- before the command"
shift
[ "$#" -ge 1 ] || die "no command after --"

# fetch writes the Expo Go cache, so it runs main's fetcher and nothing else.
if [ "$mode" = fetch ]; then
  [ "$#" -ge 2 ] && [ "$1" = node ] && [ "$2" = /tools/fetch-expo-go.mjs ] \
    || die "fetch mode runs only node /tools/fetch-expo-go.mjs"
fi

if [ "$mode" = emulator ]; then
  case "$KVM" in *[:,]*) die "paths must not contain ':' or ',', got '$KVM'" ;; esac
  [ -e "$KVM" ] || die "/dev/kvm is missing: the Android lane needs KVM on this host"
  kvm_gid="$(stat -c %g "$KVM" 2>/dev/null || true)"
  [[ "$kvm_gid" =~ ^[0-9]+$ ]] || die "cannot read the group of /dev/kvm"
  # --group-add would hand branch code root's group.
  [ "$kvm_gid" -ne 0 ] || die "/dev/kvm belongs to group 0 (root): give it a kvm group on this host"
  cpus="$(nproc 2>/dev/null || true)"
  [[ "$cpus" =~ ^[1-9][0-9]*$ ]] || die "cannot read the number of CPUs"
  [ "$cpus" -le 12 ] || cpus=12
fi

expo_go_dir="$IZI_ROOT/screenshots/cache/expo-go"
if [ "$mode" = fetch ] || [ "$mode" = emulator ]; then
  [ ! -L "$expo_go_dir" ] || die "$expo_go_dir is a link; remove it"
  mkdir -p "$expo_go_dir"
fi

args=(run --pull never --rm --init --name "$name" --label izi-screenshots)
if [ "$mode" = emulator ]; then
  args+=(--memory 20g --cpus "$cpus" --pids-limit 8192 --shm-size 2g)
else
  args+=(--memory 8g --cpus 6 --pids-limit 4096)
fi
args+=(--cap-drop ALL --security-opt no-new-privileges -w /work)
case "$mode" in
  net)
    cache_dir="$IZI_ROOT/screenshots/cache/npm"
    # Branch code writes the cache: an install may have left folders 000 there, which would break the next
    # run's npm ci. Give the owner rwx back first, as clean-work.sh does (chmod -R ignores links inside).
    if [ -d "$cache_dir" ] && [ ! -L "$cache_dir" ]; then chmod -R u+rwX -- "$cache_dir" 2>/dev/null || true; fi
    mkdir -p "$cache_dir"
    args+=(--network izi-screenshots -v "$cache_dir:/cache/npm" -e npm_config_cache=/cache/npm)
    ;;
  nonet) args+=(--network none) ;;
  fetch) args+=(--network izi-screenshots) ;;
  emulator)
    IMAGE="$ANDROID_IMAGE"
    args+=(--network none --device "$KVM" --group-add "$kvm_gid")
    ;;
esac
if [ "$branch_dir" != - ]; then args+=(-v "$branch_dir:/branch:ro"); fi
if [ "$work_dir" != - ]; then args+=(-v "$work_dir:/work"); fi
case "$mode" in
  fetch) args+=(-v "$expo_go_dir:/cache/expo-go") ;;
  emulator) args+=(-v "$expo_go_dir:/cache/expo-go:ro") ;;
esac

# An interrupted run removes its container: killing the docker client alone would leave it running.
# docker runs in the background and the script waits, because bash defers traps while a foreground
# command runs. docker stop first gives the command 5 s after a SIGTERM (the runner allows 7.5 s between
# its SIGINT and its SIGTERM), so the shooter can write what it shot; then the container is removed.
# The script ends only after the docker client has: it may still be passing on the container's output, and
# nothing of it may come after this script (no-commands.sh closes its fence then). A client that does not
# end within 2 s of its SIGTERM is killed.
pid=
# shellcheck disable=SC2329 # runs from the traps
cleanup() {
  "$DOCKER" stop --time 5 "$name" >/dev/null 2>&1 || true
  "$DOCKER" rm -f "$name" >/dev/null 2>&1 || true
  if [ -n "$pid" ]; then
    kill "$pid" 2>/dev/null || true
    (
      sleep 2
      kill -KILL "$pid" 2>/dev/null
    ) </dev/null >/dev/null 2>&1 &
    local killer=$!
    wait "$pid" 2>/dev/null || true
    kill "$killer" 2>/dev/null || true
  fi
}
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

rc=0
"$DOCKER" "${args[@]}" "$IMAGE" "$@" &
pid=$!
wait "$pid" || rc=$?
pid=
exit "$rc"
