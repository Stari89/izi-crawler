#!/usr/bin/env bash
# Tests deploy/screenshots/no-commands.sh with small commands in place of a container. Works in Git Bash and on
# Linux.
# shellcheck disable=SC2015 # `cond && ok || fail`: ok never fails
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../no-commands.sh"

T="$(mktemp -d)"
cleanup() {
  cd /
  rm -rf "$T"
}
trap cleanup EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# The token of a log: the one from its first line, `::stop-commands::<token>`.
token_of() { sed -n '1s/^::stop-commands::\([0-9a-f]\{32\}\)$/\1/p' "$1"; }
# The log opens with a token and closes with it on its last line.
wrapped() {
  local token
  token="$(token_of "$1")"
  [ -n "$token" ] && [ "$(tail -n 1 "$1")" = "::$token::" ]
}

# A command that writes to both streams: everything goes to stderr, inside the markers, in order.
"$SCRIPT" -- bash -c 'echo "::error::from stdout"; echo "::warning::from stderr" >&2; echo last' \
  >"$T/out" 2>"$T/log"
rc=$?
[ "$rc" -eq 0 ] && ok "exit 0 for a command that succeeds" || fail "exit $rc, wanted 0"
[ ! -s "$T/out" ] && ok "nothing on stdout" || fail "stdout: $(cat "$T/out")"
wrapped "$T/log" && ok "the log opens and closes with one token" || fail "log not wrapped: $(cat "$T/log")"
[ "$(sed -n '2,4p' "$T/log" | tr '\n' '|')" = "::error::from stdout|::warning::from stderr|last|" ] \
  && ok "the command's output sits between the markers" || fail "log: $(cat "$T/log")"

# Every run gets a new token.
"$SCRIPT" -- true 2>"$T/log2"
[ "$(token_of "$T/log")" != "$(token_of "$T/log2")" ] && ok "a new token every run" || fail "the token repeats"

# The command never sees the token: not in its environment, not in its arguments.
# shellcheck disable=SC2016  # the inner shell expands it
"$SCRIPT" -- bash -c 'env; echo "$0 $*"' arg 2>"$T/log"
token="$(token_of "$T/log")"
[ "$(grep -cF -- "$token" "$T/log")" -eq 2 ] && ok "the command does not see the token" \
  || fail "the token shows outside the markers"

# The exit code passes through, and the closing line still comes.
"$SCRIPT" -- bash -c 'echo failing; exit 7' 2>"$T/log"
rc=$?
[ "$rc" -eq 7 ] && ok "the command's exit code passes through" || fail "exit $rc, wanted 7"
wrapped "$T/log" && ok "the closing line comes after a failure" || fail "log not wrapped after a failure"

# --stdout: the command's stdout goes to the file (data); its stderr and the markers to the log.
"$SCRIPT" --stdout "$T/data" -- bash -c 'echo "{\"a\":1}"; echo note >&2' >"$T/out" 2>"$T/log"
rc=$?
[ "$rc" -eq 0 ] || fail "--stdout: exit $rc, wanted 0"
[ "$(cat "$T/data")" = '{"a":1}' ] && ok "--stdout writes only the command's stdout to the file" \
  || fail "data: $(cat "$T/data")"
[ ! -s "$T/out" ] && ok "--stdout: nothing on stdout" || fail "--stdout: stdout: $(cat "$T/out")"
wrapped "$T/log" && [ "$(sed -n 2p "$T/log")" = note ] && ok "--stdout: stderr stays in the log, wrapped" \
  || fail "--stdout log: $(cat "$T/log")"

# Refused: exit 2, the command never runs.
for args in "x -- true" "--stdout" "--stdout $T/data true" "--"; do
  rm -f "$T/ran"
  # shellcheck disable=SC2086 # the words are the arguments
  "$SCRIPT" $args 2>/dev/null
  rc=$?
  [ "$rc" -eq 2 ] && ok "refuses: $args" || fail "accepts '$args' (exit $rc)"
done
"$SCRIPT" x -- touch "$T/ran" 2>/dev/null
[ ! -e "$T/ran" ] && ok "a refused call runs nothing" || fail "a refused call ran the command"

# A SIGTERM or SIGINT to the wrapper (the runner's cancel) reaches the command as a SIGTERM; the wrapper waits
# for it to finish its own clean-up, exits with its code and still closes the log.
cat >"$T/slow" <<'SLOW_EOF'
#!/usr/bin/env bash
# Like run-in-container.sh: runs until stopped, and takes a moment to clean up on a SIGTERM.
sleep 30 &
child=$!
trap 'kill "$child"; sleep 1; echo stopped >"$1"; exit 143' TERM
touch "$2"
wait "$child"
SLOW_EOF
chmod +x "$T/slow"
for sig in TERM INT; do
  rm -f "$T/stopped" "$T/started"
  # Job control on: a background job of a script would start with SIGINT ignored, which the runner's step
  # shell (exec, in the foreground) does not.
  set -m
  "$SCRIPT" -- "$T/slow" "$T/stopped" "$T/started" 2>"$T/log" &
  wrapper=$!
  set +m
  for _ in $(seq 1 50); do [ -e "$T/started" ] && break; sleep 0.1; done
  kill -"$sig" "$wrapper"
  wait "$wrapper"
  rc=$?
  [ "$rc" -eq 143 ] && ok "SIG$sig: exits with the command's code" || fail "SIG$sig: exit $rc, wanted 143"
  [ -e "$T/stopped" ] && ok "SIG$sig: the command got a SIGTERM and finished its clean-up" \
    || fail "SIG$sig: the command did not finish its clean-up"
  wrapped "$T/log" && ok "SIG$sig: the closing line comes" || fail "SIG$sig: log not wrapped: $(cat "$T/log")"
done

# Something the command left behind that still writes to its output (a docker client still passing on a
# container's lines): nothing of it comes after the closing line, and the wrapper still ends within a bound.
start=$SECONDS
# shellcheck disable=SC2016  # the inner shell expands it
"$SCRIPT" -- bash -c '(for _ in $(seq 1 100); do echo "::error::late"; sleep 0.1; done) & echo first' 2>"$T/late.log"
rc=$?
took=$((SECONDS - start))
sleep 1.5
[ "$rc" -eq 0 ] || fail "late writer: exit $rc, wanted 0"
wrapped "$T/late.log" && ok "late writer: no line comes after the closing line" \
  || fail "late writer: log not wrapped: $(tail -n 3 "$T/late.log" | tr '\n' '|')"
[ "$took" -le 5 ] && ok "late writer: the wrapper ends within the bound (${took} s)" || fail "late writer: took ${took} s"

# With run-in-container.sh as the command (a stub docker): the runner's SIGINT to the step still stops and
# removes the container.
cat >"$T/docker" <<'STUB_EOF'
#!/usr/bin/env bash
if [ "$1" = stop ] || [ "$1" = rm ]; then
  echo "$1" >>"$STUB_RM"
  exit 0
fi
touch "$STUB_STARTED"
sleep 30 &
child=$!
trap 'kill "$child"; exit 143' TERM
wait "$child"
STUB_EOF
chmod +x "$T/docker"
mkdir -p "$T/work"
rm -f "$T/started"
set -m
IZI_DOCKER="$T/docker" IZI_ROOT="$T/root" STUB_RM="$T/rm" STUB_STARTED="$T/started" \
  "$SCRIPT" -- "$HERE/../run-in-container.sh" nonet izi-shots-test - "$T/work" -- true 2>"$T/log" &
wrapper=$!
set +m
for _ in $(seq 1 50); do [ -e "$T/started" ] && break; sleep 0.1; done
kill -INT "$wrapper"
wait "$wrapper"
rc=$?
[ "$rc" -eq 143 ] && ok "run-in-container.sh: exits 143 on the runner's SIGINT" || fail "run-in-container.sh: exit $rc, wanted 143"
[ "$(tr '\n' ' ' <"$T/rm" 2>/dev/null)" = "stop rm " ] && ok "run-in-container.sh: the container is stopped and removed" \
  || fail "run-in-container.sh: docker calls: $(cat "$T/rm" 2>/dev/null)"
wrapped "$T/log" && ok "run-in-container.sh: the closing line comes" || fail "run-in-container.sh: log not wrapped"

if [ "$FAILS" -gt 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
