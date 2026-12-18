#!/bin/bash
# Installs and registers the GitHub Actions runner for gha-runner on the Mac, then starts it as a
# LaunchDaemon. Run as the admin user from this folder:  bash install-runner.sh
# Run setup-toolchain.sh first: the runner's PATH comes from ~gha-runner/tools/env.sh.
#
# Registration asks for a token: GitHub repo → Settings → Actions → Runners → New self-hosted runner,
# copy the token after --token. It is valid for an hour and is typed only here, never stored.
#
# Runner v2.339.1 (newest on 18 Dec 2026); the checksum is the release asset's published sha256.
set -euo pipefail

RUNNER_VERSION=2.339.1
RUNNER_SHA256=7858ee3f0b31047857e4d2a5ab1858ac57dc585152033cc3c806434376826962
REPO_URL=https://github.com/Stari89/izi-crawler
RUNNER_NAME=mac-mini
RUNNER_LABELS=mac
RUNNER_USER=gha-runner
RUNNER_DIR=/Users/$RUNNER_USER/actions-runner
PLIST_NAME=com.github.actions-runner.izi-crawler.plist
here=$(cd "$(dirname "$0")" && pwd)

as_runner() { sudo -u "$RUNNER_USER" -H "$@"; }

as_runner test -f "/Users/$RUNNER_USER/tools/env.sh" || { echo "Run setup-toolchain.sh as $RUNNER_USER first." >&2; exit 1; }

if ! as_runner test -x "$RUNNER_DIR/config.sh"; then
  tarball="actions-runner-osx-arm64-$RUNNER_VERSION.tar.gz"
  as_runner mkdir -p "$RUNNER_DIR"
  as_runner curl -fsSL "https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/$tarball" -o "$RUNNER_DIR/$tarball"
  echo "$RUNNER_SHA256  $RUNNER_DIR/$tarball" | as_runner shasum -a 256 -c -
  as_runner tar -xzf "$RUNNER_DIR/$tarball" -C "$RUNNER_DIR"
  as_runner rm "$RUNNER_DIR/$tarball"
fi

if ! as_runner test -f "$RUNNER_DIR/.runner"; then
  # Prompts for the registration token, unless RUNNER_TOKEN_FILE names a file holding it (deleted after use).
  # macOS bash 3.2: an empty array is "unbound" under set -u, hence the ${a[@]+...} form below.
  token_args=()
  if [ -n "${RUNNER_TOKEN_FILE:-}" ]; then
    token_args=(--token "$(cat "$RUNNER_TOKEN_FILE")")
    rm -f "$RUNNER_TOKEN_FILE"
  fi
  # shellcheck disable=SC2016 # expanded by the inner shell
  as_runner bash -c 'cd "$1" && shift && ./config.sh "$@"' \
    _ "$RUNNER_DIR" --url "$REPO_URL" --name "$RUNNER_NAME" --labels "$RUNNER_LABELS" --work _work --replace ${token_args[@]+"${token_args[@]}"}
fi

# The runner reads its PATH from .path and other variables from .env at start. After config.sh, which
# writes both from the calling environment (the default PATH, without the tools).
# shellcheck disable=SC2016 # expanded by the runner user's shell
as_runner bash -c '. ~/tools/env.sh && printf "%s\n" "$PATH" > ~/actions-runner/.path && printf "LANG=%s\nLC_ALL=%s\nGEM_HOME=%s\n" "$LANG" "$LC_ALL" "$GEM_HOME" > ~/actions-runner/.env'

as_runner mkdir -p "$RUNNER_DIR/_diag"
sudo install -m 644 -o root -g wheel "$here/$PLIST_NAME" "/Library/LaunchDaemons/$PLIST_NAME"
sudo launchctl bootout "system/${PLIST_NAME%.plist}" 2>/dev/null || true
sudo launchctl bootstrap system "/Library/LaunchDaemons/$PLIST_NAME"
echo "Runner started. Check: sudo launchctl print system/${PLIST_NAME%.plist} | grep state"
