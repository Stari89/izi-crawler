#!/bin/bash
# Sets up shots-runner, the user the iOS lane of "Screenshots" runs as on the Mac. Safe to run again.
# Run as that user, from a folder it can read, with lib-node.sh beside this script:
#   sudo -u shots-runner -H bash setup-shots-user.sh
# Run as the admin user (bash setup-shots-user.sh), it first creates the user if missing (a standard
# user; macOS asks for its password), closes its home and gha-runner's to other users (chmod 700), and then
# runs itself as that user. As that user it refuses to go on while it is an administrator or can open
# gha-runner's home.
# Needs Xcode (selected with xcode-select) and its iOS 27.3 simulator runtime.
set -euo pipefail

SHOTS_USER='shots-runner'
IOS_RUNTIME=com.apple.CoreSimulator.SimRuntime.iOS-27-3
USERS_DIR=${IZI_USERS_DIR:-/Users} # overridden by the test only
BUILD_HOME=$USERS_DIR/gha-runner
here=$(cd "$(dirname "$0")" && pwd)

if [ "$(id -un)" != "$SHOTS_USER" ]; then
  if ! id "$SHOTS_USER" >/dev/null 2>&1; then
    sudo sysadminctl -addUser "$SHOTS_USER" -fullName "Screenshots runner" -password -
  fi
  for home in "$BUILD_HOME" "$USERS_DIR/$SHOTS_USER"; do
    if [ -d "$home" ]; then
      echo "Closing $home to other users: sudo chmod 700 $home"
      sudo chmod 700 "$home"
    fi
  done
  exec sudo -u "$SHOTS_USER" -H bash "$here/$(basename "$0")"
fi

# Branch code runs as this user: not an administrator, and nothing of the build runner's to read.
if dseditgroup -o checkmember -m "$SHOTS_USER" admin >/dev/null 2>&1; then
  echo "error: $SHOTS_USER is an administrator; it must be a standard user." >&2
  exit 1
fi
if test -r "$BUILD_HOME" || test -x "$BUILD_HOME"; then
  echo "error: $SHOTS_USER can open $BUILD_HOME. Fix it as the admin user: sudo chmod 700 $BUILD_HOME" >&2
  exit 1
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
