#!/usr/bin/env bash
# Tests deploy/screenshots/ios-job-state.sh with a stub curl and a stub sleep on PATH. Works in Git Bash and on
# Linux; needs jq.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../ios-job-state.sh"

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# The stub curl: call n answers with the file answers/<n>, or the last one there is. An answer of FAIL is a
# request that fails. Arguments go to args.log, stdin to stdin.log.
mkdir "$T/bin" "$T/answers"
cat >"$T/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$@" >>"$STUB_DIR/args.log"
cat >>"$STUB_DIR/stdin.log"
echo call >>"$STUB_DIR/calls.log"
n="$(grep -c call "$STUB_DIR/calls.log")"
while [ "$n" -gt 1 ] && [ ! -e "$STUB_DIR/answers/$n" ]; do n=$((n - 1)); done
if [ "$(cat "$STUB_DIR/answers/$n")" = FAIL ]; then
  echo "curl: (22) The requested URL returned error: 502" >&2
  exit 22
fi
cat "$STUB_DIR/answers/$n"
STUB
cat >"$T/bin/sleep" <<'STUB'
#!/usr/bin/env bash
echo "$1" >>"$STUB_DIR/sleeps.log"
STUB
chmod +x "$T/bin/curl" "$T/bin/sleep"

jobs() { printf '{"total_count":2,"jobs":[{"name":"prepare","status":"completed"},{"name":"ios","status":"%s"}]}' "$1"; }

# state <wanted> <what> <answers> [arguments...]: answers are separated by spaces; a word is ios's status,
# FAIL a failed request, NONE a job list without ios, HTML an answer that is not JSON.
TOKEN_VALUE=not-a-real-one
state() {
  local wanted="$1" what="$2" answers="$3" n=0 answer out rc
  shift 3
  rm -f "$T"/*.log "$T"/answers/*
  for answer in $answers; do
    n=$((n + 1))
    case "$answer" in
      FAIL) echo FAIL ;;
      NONE) echo '{"total_count":1,"jobs":[{"name":"publish-ios","status":"queued"}]}' ;;
      HTML) echo '<html>' ;;
      *) jobs "$answer" ;;
    esac >"$T/answers/$n"
  done
  out="$(PATH="$T/bin:$PATH" STUB_DIR="$T" GITHUB_API_URL=https://api.example.invalid GITHUB_REPOSITORY=o/r \
    GITHUB_RUN_ID=42 TOKEN="$TOKEN_VALUE" bash "$SCRIPT" "$@" 2>"$T/err.log" | tr -d '\r'; exit "${PIPESTATUS[0]}")"
  rc=$?
  if [ "$rc" -eq 0 ] && [ "$out" = "$wanted" ]; then ok "$what"; else fail "$what: rc=$rc out='$out', wanted '$wanted'; $(cat "$T/err.log")"; fi
}
calls() {
  local n
  n="$(grep -c call "$T/calls.log")"
  if [ "$n" -eq "$1" ]; then ok "  after $1 requests"; else fail "  $n requests, wanted $1"; fi
}

state waiting 'queued is waiting' queued
calls 1
if grep -qxF 'https://api.example.invalid/repos/o/r/actions/runs/42/jobs?per_page=100' "$T/args.log"; then
  ok 'asks for the jobs of this run'
else
  fail "the address: $(cat "$T/args.log")"
fi
if grep -qF "$TOKEN_VALUE" "$T/args.log"; then fail 'the token is in the arguments'; else ok 'the token is not in the arguments'; fi
if grep -qxF "Authorization: Bearer $TOKEN_VALUE" "$T/stdin.log"; then ok 'the token goes in on stdin'; else fail 'no token on stdin'; fi

state waiting 'waiting is waiting' waiting
state waiting 'pending is waiting' pending
state waiting 'requested is waiting' requested
state shooting 'in_progress is shooting' in_progress
state 'done' 'completed is done' completed
state absent 'no job named ios is absent' NONE

state shooting '--wait: asks again while it is queued' 'queued queued in_progress' --wait 20
calls 3
if [ "$(tr '\n' ' ' <"$T/sleeps.log")" = '10 10 ' ]; then ok '  10 s apart'; else fail "  sleeps: $(cat "$T/sleeps.log")"; fi
state waiting '--wait: gives up after the time' queued --wait 20
calls 3
state absent '--wait: does not wait for a job that is not there' NONE --wait 20
calls 1

state unknown 'a request that keeps failing is unknown' FAIL
calls 3
state unknown 'an answer that is not JSON is unknown' HTML
calls 3
state unknown 'a status it does not know is unknown' something_new
state shooting 'a request that fails twice is asked again' 'FAIL FAIL in_progress'
calls 3
state unknown '--wait: a failure while waiting is unknown' 'queued FAIL' --wait 20

for arguments in '--wait' '--wait x' 'more'; do
  # shellcheck disable=SC2086 # split on purpose
  TOKEN=x GITHUB_API_URL=x GITHUB_REPOSITORY=x GITHUB_RUN_ID=1 bash "$SCRIPT" $arguments >/dev/null 2>&1
  rc=$?
  if [ "$rc" -eq 2 ]; then ok "refuses '$arguments'"; else fail "'$arguments': exit $rc, wanted 2"; fi
done

[ "$FAILS" -eq 0 ] || {
  echo "$FAILS failed"
  exit 1
}
echo "all passed"
