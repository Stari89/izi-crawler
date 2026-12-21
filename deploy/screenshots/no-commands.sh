#!/usr/bin/env bash
# Usage: no-commands.sh [--stdout <file>] -- <command...>
# Runs <command> with GitHub's workflow commands (`::error::`, `::add-mask::`, ...) switched off for its output:
# branch code prints into the step log, and a line of it must never act as a command. Prints
# `::stop-commands::<token>` before the command and `::<token>::` after it, also when it fails or is stopped,
# with a random token the command never sees (not exported, never in its arguments).
# The log goes to stderr, on one stream: the command's stderr, and its stdout too unless --stdout sends that
# to <file> (data, not log). The command writes into a pipe, never to the log itself; the wrapper's reader
# passes the pipe on to the log. After the command has ended the reader gets 2 s to reach the pipe's end
# (whatever the command left behind may still hold it); then it is killed, and only after the reader has
# ended comes the closing line. So no line of the command can come after it.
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

pipe_dir=
reader=
# shellcheck disable=SC2329 # runs from the EXIT trap
finish() {
  if [ -n "$reader" ]; then
    # The wrapper's own write end goes; the reader ends when nothing else holds one, or is killed after 2 s.
    exec 3>&-
    (
      sleep 2
      kill "$reader" 2>/dev/null
    ) </dev/null >/dev/null 2>&1 &
    local killer=$! status=0
    wait "$reader" 2>/dev/null || status=$?
    # A signal ends wait early: wait again until the reader has ended.
    while kill -0 "$reader" 2>/dev/null; do
      status=0
      wait "$reader" 2>/dev/null || status=$?
    done
    kill "$killer" 2>/dev/null || true
    # A reader cut off may have left half a line: the closing line starts on a line of its own.
    if [ "$status" -ne 0 ]; then echo >&2; fi
  fi
  echo "::$token::" >&2
  if [ -n "$pipe_dir" ]; then rm -rf -- "$pipe_dir"; fi
}

echo "::stop-commands::$token" >&2
trap finish EXIT

pipe_dir="$(mktemp -d)"
mkfifo "$pipe_dir/log"
cat <"$pipe_dir/log" >&2 &
reader=$!
# Held open until the end, so the reader cannot reach the pipe's end before the command has started.
exec 3>"$pipe_dir/log"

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
  "$@" >"$out" 2>&3 3>&- &
else
  "$@" >&3 2>&3 3>&- &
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
