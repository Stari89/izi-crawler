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
[ -n "${EXPO_TOKEN:-}" ] || die "EXPO_TOKEN is not set"
[ -n "${EAS_PROJECT_ID:-}" ] || die "EAS_PROJECT_ID is not set"
[ -f package.json ] && [ -f apps/mobile/package.json ] || die "run from the repo root (no apps/mobile/package.json in $(pwd))"

keystore_dir="$IZI_ROOT/android/keystore"
cache_dir="$IZI_ROOT/android/cache"
[ -f "$keystore_dir/keystore.jks" ] || die "no keystore at $keystore_dir/keystore.jks"
[ -f "$keystore_dir/credentials.json" ] || die "no credentials.json in $keystore_dir"

repo="$(pwd)"
creds="$repo/apps/mobile/credentials.json"

# eas-cli reads credentials.json from the project dir (apps/mobile) and the keystore from its keystorePath
# (/keystore/keystore.jks, the read-only mount). The copy holds the keystore passwords, so it must leave the
# checkout on every exit path, including a failed or interrupted build.
cleanup() { rm -f "$creds"; }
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
# output reach the inner script as positional arguments, not spliced into its text.
rc=0
# shellcheck disable=SC2016 # expanded by the inner shell
"$DOCKER" run --rm --memory 8g --cpus 6 \
  -v "$repo:/work" \
  -v "$cache_dir:/cache" \
  -v "$keystore_dir:/keystore:ro" \
  -w /work \
  -e EXPO_TOKEN -e EAS_PROJECT_ID -e APP_VERSION -e ANDROID_VERSION_CODE \
  -e npm_config_cache=/cache/npm \
  -e GRADLE_USER_HOME=/cache/gradle \
  -e EAS_LOCAL_BUILD_WORKINGDIR=/tmp/eas-build \
  "$IMAGE" \
  bash -euo pipefail -c 'npm ci
cd apps/mobile
eas build --local --non-interactive --platform android --profile "$1" --output "$2"' \
  build "$profile" "/work/$out" || rc=$?

if [ "$rc" -ne 0 ]; then
  log "error: the build container failed (exit $rc)"
  exit "$rc"
fi
if [ ! -s "$out" ]; then
  log "error: the build finished but the APK $out is missing or empty"
  exit 1
fi
log "built $out"
