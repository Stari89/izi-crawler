#!/bin/bash
# Installs the pinned iOS build tools into the runner user's home on the Mac.
# Run as that user, from a folder it can read:  sudo -u gha-runner -H bash setup-toolchain.sh
# Needs Xcode (selected with xcode-select) and Homebrew's ruby@3.4. Safe to run again.
#
# Versions, checked 18 Dec 2026:
#   Node: pinned in lib-node.sh, which must be beside this script.
#   eas-cli 28.2.0: the same as the Android builder (deploy/builder/Dockerfile).
#   fastlane 2.243.0 (needs Ruby >= 3.3) and CocoaPods 1.17.0: the newest on rubygems.org.
#   Ruby 3.4 rather than Homebrew's default 4.0: a new major that gems may not support yet.
set -euo pipefail

# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib-node.sh
. "$(cd "$(dirname "$0")" && pwd)/lib-node.sh"

EAS_CLI_VERSION=28.2.0
FASTLANE_VERSION=2.243.0
COCOAPODS_VERSION=1.17.0
RUBY_BIN=/opt/homebrew/opt/ruby@3.4/bin

tools="$HOME/tools"
mkdir -p "$tools"

[ -x "$RUBY_BIN/ruby" ] || { echo "Missing $RUBY_BIN/ruby: run 'brew install ruby@3.4' as the admin user." >&2; exit 1; }
xcodebuild -version >/dev/null || { echo "Xcode is not selected: run 'sudo xcode-select -s /Applications/Xcode-<version>.app'." >&2; exit 1; }

install_node "$tools"

# The environment builds use: sourced by the runner and by anyone checking the tools by hand.
cat > "$tools/env.sh" <<EOF
export PATH="$tools/node/bin:$tools/gems/bin:$RUBY_BIN:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export GEM_HOME="$tools/gems"
export LANG=en_US.UTF-8
export LC_ALL=en_US.UTF-8
EOF
# shellcheck source=/dev/null
. "$tools/env.sh"

npm install -g "eas-cli@$EAS_CLI_VERSION" "eas-cli-local-build-plugin@$EAS_CLI_VERSION"
gem install --no-document fastlane -v "$FASTLANE_VERSION"
gem install --no-document cocoapods -v "$COCOAPODS_VERSION"

echo "Installed:"
echo "  node $(node --version), npm $(npm --version)"
echo "  $(eas --version)"
echo "  eas-cli-local-build-plugin $(eas-cli-local-build-plugin --version)"
echo "  fastlane $(fastlane --version 2>/dev/null | grep -Eo '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
echo "  cocoapods $(pod --version)"
echo "  $(ruby --version)"
echo "  $(xcodebuild -version | head -1)"
