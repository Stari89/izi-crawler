#!/usr/bin/env bash
# Usage: build.sh <staging|beta> <version-name> <version-code> <output-apk>
# Run from the repo root. Builds the Android APK with `eas build --local` in a throwaway builder container
# and writes it to <output-apk> (a path relative to the repo root).
# Env: EXPO_TOKEN and EAS_PROJECT_ID (required), IZI_ROOT, IZI_DOCKER (default docker; tests use a stub).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

DOCKER="${IZI_DOCKER:-docker}"
IMAGE=izi-crawler-builder:local

profile="${1:-}"
version="${2:-}"
code="${3:-}"
out="${4:-}"

# Validate everything before touching the checkout or starting docker. An empty APP_VERSION would
# otherwise build as 0.0.0.
die() {
  echo "error: $*" >&2
  exit 2
}
case "$profile" in staging | beta) ;; *) die "profile must be 'staging' or 'beta', got '$profile'" ;; esac
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9]+-g[0-9a-f]+)?$ ]] || die "version must be X.Y.Z or X.Y.Z-N-g<hex>, got '$version'"
[[ "$code" =~ ^[1-9][0-9]{0,9}$ ]] && [ "$code" -le 2100000000 ] || die "version code must be an integer from 1 to 2100000000, got '$code'"
# The output is written through the /work mount, so it must stay inside the repo.
case "/$out/" in
  // | //*) die "output must be a path relative to the repo root, got '$out'" ;;
  */../*) die "output must stay inside the repo, got '$out'" ;;
esac
case "$out" in -*) die "output must not start with '-', got '$out'" ;; esac
[ -n "${EXPO_TOKEN:-}" ] || die "EXPO_TOKEN is not set"
[ -n "${EAS_PROJECT_ID:-}" ] || die "EAS_PROJECT_ID is not set"
[ -f package.json ] && [ -f apps/mobile/package.json ] || die "run from the repo root (no apps/mobile/package.json in $(pwd))"

keystore_dir="$IZI_ROOT/android/keystore"
cache_dir="$IZI_ROOT/android/cache"
[ -f "$keystore_dir/keystore.jks" ] || die "no keystore at $keystore_dir/keystore.jks"
[ -f "$keystore_dir/credentials.json" ] || die "no credentials.json in $keystore_dir"

repo="$(pwd)"
creds="$repo/apps/mobile/credentials.json"
# A leftover (or a symlink planted there) is not ours to overwrite or delete; the workflow clears leftovers.
if [ -e "$creds" ] || [ -L "$creds" ]; then
  die "$creds already exists; remove it first"
fi

# Unique per run, so an interrupted build stops and removes exactly its own containers. The label lets the
# workflow's cleanup step remove any left behind if this script is killed without running its traps.
container="izi-android-build-$$-$(date +%s)"
verifier="$container-verify"
started=0
pid=
badging_file="$(mktemp)"

# eas-cli reads credentials.json from the project dir (apps/mobile) and the keystore from its keystorePath
# (/keystore/keystore.jks, the read-only mount). The copy holds the keystore passwords, so it must leave the
# checkout on every exit path, including a failed or interrupted build. An interrupted build also removes its
# container: killing the docker client alone would leave it running with EXPO_TOKEN.
cleanup() {
  if [ "$started" -eq 1 ]; then
    "$DOCKER" rm -f "$container" "$verifier" >/dev/null 2>&1 || true
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
  fi
  rm -f "$creds" "$badging_file"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Created as the calling user, whose UID the image's builder user has, so the container can write them.
mkdir -p "$cache_dir/npm" "$cache_dir/gradle" "$(dirname "$out")"
rm -f "$out"
(
  umask 077
  cp "$keystore_dir/credentials.json" "$creds"
)
chmod 600 "$creds"

export APP_VERSION="$version" ANDROID_VERSION_CODE="$code"
log "building $profile $version ($code)"
# Secrets go in by name (-e NAME), so their values never appear in an argument list. The profile and
# output reach the inner script as positional arguments, not spliced into its text. The first npm ci
# (third-party install scripts) runs without EXPO_TOKEN; that covers only this first install, since the
# local build plugin installs again inside eas build with the token in its env. --init gives the container a
# PID 1 that forwards signals.
# docker runs in the background and the script waits for it: bash defers traps while a foreground command
# runs, so a TERM from the runner would otherwise wait for the whole build.
rc=0
started=1
# shellcheck disable=SC2016 # expanded by the inner shell
"$DOCKER" run --rm --init --name "$container" --label izi-android-build --memory 8g --cpus 6 \
  -v "$repo:/work" \
  -v "$cache_dir:/cache" \
  -v "$keystore_dir:/keystore:ro" \
  -w /work \
  -e EXPO_TOKEN -e EAS_PROJECT_ID -e APP_VERSION -e ANDROID_VERSION_CODE \
  -e npm_config_cache=/cache/npm \
  -e GRADLE_USER_HOME=/cache/gradle \
  -e EAS_LOCAL_BUILD_WORKINGDIR=/tmp/eas-build \
  "$IMAGE" \
  bash -euo pipefail -c 'env -u EXPO_TOKEN npm ci
cd apps/mobile
eas build --local --non-interactive --platform android --profile "$1" --output "$2"' \
  build "$profile" "/work/$out" &
pid=$!
wait "$pid" || rc=$?
pid=

if [ "$rc" -ne 0 ]; then
  log "error: the build container failed (exit $rc)"
  exit "$rc"
fi
if [ ! -s "$out" ]; then
  log "error: the build finished but the APK $out is missing or empty"
  exit 1
fi

# The APK must carry the version it is published as. aapt2 reads it in a second short container: no
# secrets, no keystore, no network, the checkout read-only. Only one build-tools version is installed. The
# output goes to a temp file because the container runs in the background (see above).
log "checking the APK version"
rc=0
# shellcheck disable=SC2016 # expanded by the inner shell
"$DOCKER" run --rm --name "$verifier" --label izi-android-build --network none \
  -v "$repo:/work:ro" \
  -w /work \
  "$IMAGE" \
  bash -euo pipefail -c 'aapt2="$(ls -d "$ANDROID_HOME"/build-tools/*/aapt2 | tail -n 1)"
"$aapt2" dump badging "$1"' \
  verify "/work/$out" >"$badging_file" &
pid=$!
wait "$pid" || rc=$?
pid=
if [ "$rc" -ne 0 ]; then
  log "error: could not read the APK version (aapt2 exit $rc)"
  rm -f "$out"
  exit 1
fi
package_line="$(grep -m 1 '^package:' "$badging_file" || true)"
got_code="$(sed -n "s/.* versionCode='\([^']*\)'.*/\1/p" <<<"$package_line")"
got_name="$(sed -n "s/.* versionName='\([^']*\)'.*/\1/p" <<<"$package_line")"
if [ "$got_code" != "$code" ] || [ "$got_name" != "$version" ]; then
  log "error: the APK has versionCode '$got_code' and versionName '$got_name', expected '$code' and '$version'"
  rm -f "$out"
  exit 1
fi
log "built $out ($version, $code)"
