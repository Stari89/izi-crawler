#!/bin/bash
# Installs and registers a GitHub Actions runner on the Mac, then starts it as a LaunchDaemon. Run as the
# admin user from this folder:  bash install-runner.sh [gha-runner|shots-runner]
#   gha-runner (the default): "Build iOS". Run setup-toolchain.sh as that user first.
#   shots-runner: the iOS lane of "Screenshots". Run setup-shots-user.sh first.
# The runner's PATH comes from that user's ~/tools/env.sh.
# IZI_DRY_RUN=1 prints each command that would change something, prefixed "+ ", and changes nothing.
#
# Registration asks for a token: GitHub repo → Settings → Actions → Runners → New self-hosted runner,
# copy the token after --token. It is valid for an hour and is typed only here, never stored.
# RUNNER_TOKEN_FILE may name a file that holds it instead. The token is then an argument of config.sh, which
# every user can read with ps while the runner registers, and branch code runs as shots-runner during a job. So
# the file is refused, unread, while a job of shots-runner runs, whichever runner is installed. Do not start one
# meanwhile either.
#
# Runner v2.339.1 (newest on 18 Dec 2026); the checksum is the release asset's published sha256.
set -euo pipefail

RUNNER_VERSION=2.339.1
RUNNER_SHA256=7858ee3f0b31047857e4d2a5ab1858ac57dc585152033cc3c806434376826962
REPO_URL=https://github.com/Stari89/izi-crawler
RUNNER_USER=${1-gha-runner}
case $RUNNER_USER in
  gha-runner)
    RUNNER_NAME=mac-mini
    RUNNER_LABELS=mac
    PLIST_NAME=com.github.actions-runner.izi-crawler.plist
    SETUP_SCRIPT=setup-toolchain.sh
    # shellcheck disable=SC2016 # expanded by the runner user's shell
    write_env='printf "LANG=%s\nLC_ALL=%s\nGEM_HOME=%s\n" "$LANG" "$LC_ALL" "$GEM_HOME" > ~/actions-runner/.env'
    ;;
  shots-runner)
    RUNNER_NAME=mac-shots
    RUNNER_LABELS=mac-shots
    PLIST_NAME=com.github.actions-runner.izi-crawler-shots.plist
    SETUP_SCRIPT=setup-shots-user.sh
    # shellcheck disable=SC2016 # expanded by the runner user's shell
    write_env='printf "LANG=%s\nLC_ALL=%s\n" "$LANG" "$LC_ALL" > ~/actions-runner/.env'
    ;;
  *)
    echo "error: unknown runner '$RUNNER_USER'" >&2
    exit 2
    ;;
esac
RUNNER_DIR=/Users/$RUNNER_USER/actions-runner
here=$(cd "$(dirname "$0")" && pwd)

# Every command that changes something goes through run; checks do not.
run() {
  if [ -n "${IZI_DRY_RUN:-}" ]; then
    echo "+ $*"
  else
    "$@"
  fi
}
as_runner() { run sudo -u "$RUNNER_USER" -H "$@"; }
runner_test() { sudo -u "$RUNNER_USER" -H test "$@"; }

runner_test -f "/Users/$RUNNER_USER/tools/env.sh" || { echo "Run $SETUP_SCRIPT as $RUNNER_USER first." >&2; exit 1; }

# closed <user> <home>: stops unless that user can neither list nor enter the other's home. macOS homes are
# open to every user by default (group staff).
closed() {
  if sudo -u "$1" -H test -r "$2" || sudo -u "$1" -H test -x "$2"; then
    echo "error: $1 can open $2. Fix it as the admin user: sudo chmod 700 $2" >&2
    exit 1
  fi
}
# Branch code runs as shots-runner, so neither runner user may see into the other's home.
if [ "$RUNNER_USER" = shots-runner ]; then
  closed shots-runner /Users/gha-runner
  closed gha-runner /Users/shots-runner
fi

if ! runner_test -x "$RUNNER_DIR/config.sh"; then
  tarball="actions-runner-osx-arm64-$RUNNER_VERSION.tar.gz"
  as_runner mkdir -p "$RUNNER_DIR"
  as_runner curl -fsSL "https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/$tarball" -o "$RUNNER_DIR/$tarball"
  as_runner shasum -a 256 -c - <<<"$RUNNER_SHA256  $RUNNER_DIR/$tarball"
  as_runner tar -xzf "$RUNNER_DIR/$tarball" -C "$RUNNER_DIR"
  as_runner rm "$RUNNER_DIR/$tarball"
fi

# no_job_running: stops when a job of shots-runner runs, or when that cannot be told.
no_job_running() {
  local status=0
  id shots-runner >/dev/null 2>&1 || return 0
  # As root: macOS shows another user's command lines to no one else. The brackets keep the pattern from
  # matching a command line that holds it.
  sudo pgrep -u shots-runner -f '[R]unner[.]Worker' >/dev/null || status=$?
  case $status in
    1) return 0 ;;
    0) echo "error: a job of shots-runner is running, and its branch code could read the token in the process list. Wait until it has ended, or run this without RUNNER_TOKEN_FILE and type the token." >&2 ;;
    *) echo "error: cannot tell whether a job of shots-runner is running (pgrep exited with $status). Run this without RUNNER_TOKEN_FILE and type the token." >&2 ;;
  esac
  exit 1
}

if ! runner_test -f "$RUNNER_DIR/.runner"; then
  # Prompts for the registration token, unless RUNNER_TOKEN_FILE names a file holding it (deleted after use).
  # macOS bash 3.2: an empty array is "unbound" under set -u, hence the ${a[@]+...} form below.
  token_args=()
  if [ -n "${RUNNER_TOKEN_FILE:-}" ]; then
    no_job_running
    if [ -n "${IZI_DRY_RUN:-}" ]; then
      token_args=(--token '<token>') # a dry run does not read it
    else
      token_args=(--token "$(cat "$RUNNER_TOKEN_FILE")")
    fi
    run rm -f "$RUNNER_TOKEN_FILE"
  fi
  # shellcheck disable=SC2016 # expanded by the inner shell
  as_runner bash -c 'cd "$1" && shift && ./config.sh "$@"' \
    _ "$RUNNER_DIR" --url "$REPO_URL" --name "$RUNNER_NAME" --labels "$RUNNER_LABELS" --work _work --replace ${token_args[@]+"${token_args[@]}"}
fi

# The runner reads its PATH from .path and other variables from .env at start. After config.sh, which
# writes both from the calling environment (the default PATH, without the tools).
# shellcheck disable=SC2016 # expanded by the runner user's shell
as_runner bash -c '. ~/tools/env.sh && printf "%s\n" "$PATH" > ~/actions-runner/.path && '"$write_env"

as_runner mkdir -p "$RUNNER_DIR/_diag"
run sudo install -m 644 -o root -g wheel "$here/$PLIST_NAME" "/Library/LaunchDaemons/$PLIST_NAME"
run sudo launchctl bootout "system/${PLIST_NAME%.plist}" 2>/dev/null || true
run sudo launchctl bootstrap system "/Library/LaunchDaemons/$PLIST_NAME"
[ -n "${IZI_DRY_RUN:-}" ] || echo "Runner started. Check: sudo launchctl print system/${PLIST_NAME%.plist} | grep state"
