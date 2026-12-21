#!/usr/bin/env bash
# Usage: no-commands.sh [--stdout <file>] -- <command...>
# Runs <command> with GitHub's workflow commands (`::error::`, `::add-mask::`, ...) switched off for its output:
# branch code prints into the step log, and a line of it must never act as a command. Prints
# `::stop-commands::<token>` before the command and `::<token>::` after it, also when it fails or is stopped,
# with a random token the command never sees (not exported, never in its arguments).
# The log goes to stderr, on one stream, so no line of the command can pass the closing line: the command's
# stderr, and its stdout too unless --stdout sends that to <file> (data, not log).
# The workflow steps start it with exec, so it is the process the runner signals on a cancel or a timeout: it
# passes the first SIGINT or SIGTERM on to the command as a SIGTERM (a command started in the background
# ignores SIGINT), waits for it to finish, and exits with its exit code. run-in-container.sh stops its
# container on that SIGTERM.
set -euo pipefail

die() {
  echo "error: $*" >&2
  exit 2
}

out=
if [ "${1-}" = --stdout ]; then
  [ "$#" -ge 2 ] && [ -n "$2" ] || die "--stdout needs a file"
  out="$2"
  shift 2
fi
[ "${1-}" = -- ] || die "usage: no-commands.sh [--stdout <file>] -- <command...>"
shift
[ "$#" -ge 1 ] || die "no command after --"

token="$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')"
[[ "$token" =~ ^[0-9a-f]{32}$ ]] || die "cannot make a token"

echo "::stop-commands::$token" >&2
trap 'echo "::$token::" >&2' EXIT

pid=
stopping=
# shellcheck disable=SC2329 # runs from the trap
stop() {
  [ -z "$stopping" ] || return 0
  stopping=1
  if [ -n "$pid" ]; then kill -TERM "$pid" 2>/dev/null || true; fi
}
trap stop INT TERM

if [ -n "$out" ]; then
  "$@" >"$out" &
else
  "$@" >&2 &
fi
pid=$!
# A signal that came before the command started.
if [ -n "$stopping" ]; then kill -TERM "$pid" 2>/dev/null || true; fi

rc=0
wait "$pid" || rc=$?
# A signal ends wait early (status above 128) while the command still runs: wait again until it has ended.
while [ "$rc" -gt 128 ] && kill -0 "$pid" 2>/dev/null; do
  rc=0
  wait "$pid" || rc=$?
done
exit "$rc"
