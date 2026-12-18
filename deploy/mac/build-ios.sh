#!/usr/bin/env bash
# Usage: build-ios.sh <staging|beta> <version-name> <output-tar-gz>
# Run from the repo root on the Mac runner. Builds the iOS simulator app with `eas build --local` (the
# <profile>-simulator profile: unsigned, no Apple account) and writes the .tar.gz holding the .app to
# <output-tar-gz> (a path relative to the repo root), after checking the app carries <version-name>.
# Env: EXPO_TOKEN and EAS_PROJECT_ID (required). Tests override IZI_NPM, IZI_EAS and IZI_PLUTIL.
# The tools (node, eas, fastlane, pod) come from the runner's PATH, set up by setup-toolchain.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

NPM="${IZI_NPM:-npm}"
EAS="${IZI_EAS:-eas}"
PLUTIL="${IZI_PLUTIL:-plutil}"

profile="${1:-}"
version="${2:-}"
out="${3:-}"

die() {
  echo "error: $*" >&2
  exit 2
}
case "$profile" in staging | beta) ;; *) die "profile must be 'staging' or 'beta', got '$profile'" ;; esac
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9]+-g[0-9a-f]+)?$ ]] || die "version must be X.Y.Z or X.Y.Z-N-g<hex>, got '$version'"
case "/$out/" in
  // | //*) die "output must be a path relative to the repo root, got '$out'" ;;
  */../*) die "output must stay inside the repo, got '$out'" ;;
esac
case "$out" in -*) die "output must not start with '-', got '$out'" ;; esac
[ -n "${EXPO_TOKEN:-}" ] || die "EXPO_TOKEN is not set"
[ -n "${EAS_PROJECT_ID:-}" ] || die "EAS_PROJECT_ID is not set"
[ -f package.json ] && [ -f apps/mobile/package.json ] || die "run from the repo root (no apps/mobile/package.json in $(pwd))"

repo="$(pwd)"
# eas build --local copies the project here and builds in it; one per run, removed on every exit path.
work="$(mktemp -d)"
check="$(mktemp -d)"
cleanup() { rm -rf "$work" "$check"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$(dirname "$out")"
rm -f "$out"

export APP_VERSION="$version"
log "building iOS simulator app, $profile $version"
# Third-party install scripts run without EXPO_TOKEN. eas installs again inside its working copy with the
# token in its env; that is the same trade-off as the Android builder.
env -u EXPO_TOKEN "$NPM" ci
(
  cd apps/mobile
  # The plugin on PATH, so eas does not download one at run time.
  EAS_LOCAL_BUILD_PLUGIN_PATH="$(command -v eas-cli-local-build-plugin || true)" \
    EAS_LOCAL_BUILD_WORKINGDIR="$work" \
    "$EAS" build --local --non-interactive --platform ios --profile "$profile-simulator" --output "$repo/$out"
)

if [ ! -s "$out" ]; then
  log "error: the build finished but $out is missing or empty"
  exit 1
fi

# The app must carry the version it is built as: CFBundleShortVersionString in the .app's Info.plist.
tar -xzf "$out" -C "$check"
plist="$(find "$check" -maxdepth 2 -path '*.app/Info.plist' | head -n 1)"
if [ -z "$plist" ]; then
  log "error: no .app/Info.plist in $out"
  rm -f "$out"
  exit 1
fi
got="$("$PLUTIL" -extract CFBundleShortVersionString raw -o - "$plist" || true)"
if [ "$got" != "$version" ]; then
  log "error: the app has version '$got', expected '$version'"
  rm -f "$out"
  exit 1
fi
log "built $out ($version)"
