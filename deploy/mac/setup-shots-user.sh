#!/bin/bash
# Sets up shots-runner, the user the iOS lane of "Screenshots" runs as on the Mac. Safe to run again.
# Run as that user, from a folder it can read, with lib-node.sh beside this script:
#   sudo -u shots-runner -H bash setup-shots-user.sh
# Run as the admin user (bash setup-shots-user.sh), it first creates the user if missing (a standard
# user; macOS asks for its password) and then runs itself as that user.
# Needs Xcode (selected with xcode-select) and its iOS 27.3 simulator runtime.
set -euo pipefail

SHOTS_USER='shots-runner'
IOS_RUNTIME=com.apple.CoreSimulator.SimRuntime.iOS-27-3
here=$(cd "$(dirname "$0")" && pwd)

if [ "$(id -un)" != "$SHOTS_USER" ]; then
  if ! id "$SHOTS_USER" >/dev/null 2>&1; then
    sudo sysadminctl -addUser "$SHOTS_USER" -fullName "Screenshots runner" -password -
  fi
  exec sudo -u "$SHOTS_USER" -H bash "$here/$(basename "$0")"
fi

# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib-node.sh
. "$here/lib-node.sh"

tools="$HOME/tools"
mkdir -p "$tools"
install_node "$tools"

# The environment of the lane: no Homebrew, no Ruby.
cat >"$tools/env.sh" <<ENV
export PATH="$tools/node/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export LANG=en_US.UTF-8
export LC_ALL=en_US.UTF-8
ENV
# shellcheck source=/dev/null
. "$tools/env.sh"

# Expo Go's cache and the hinge test's build.
shots="$HOME/izi-shots"
mkdir -p "$shots/expo-go" "$shots/hinge"
chmod 700 "$shots" "$shots/expo-go" "$shots/hinge"

runtimes=$(xcrun simctl list runtimes)
case $runtimes in
  *"$IOS_RUNTIME"*) ;;
  *)
    echo "Missing the iOS 27.3 simulator runtime: run 'xcodebuild -downloadPlatform iOS' as the admin user." >&2
    exit 1
    ;;
esac

echo "Installed:"
echo "  node $(node --version), npm $(npm --version)"
echo "  $(xcodebuild -version | head -1)"
echo "  $IOS_RUNTIME"
