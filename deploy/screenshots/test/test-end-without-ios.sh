#!/usr/bin/env bash
# Tests deploy/screenshots/end-without-ios.sh with the real ios-job-state.sh, a stub curl and a stub sleep on
# PATH. Works in Git Bash and on Linux; needs jq.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../end-without-ios.sh"

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# The stub curl: GET number n answers with line n of gets (a status of the ios job, or FAIL), POST number n
# succeeds or fails by line n of posts; the last line goes on for ever. order.log has GET and POST in order.
mkdir "$T/bin"
cat >"$T/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$@" >>"$STUB_DIR/args.log"
cat >>"$STUB_DIR/stdin.log"
kind=GET
case " $* " in *' -X POST '*) kind=POST ;; esac
echo "$kind" >>"$STUB_DIR/order.log"
n="$(grep -c "$kind" "$STUB_DIR/order.log")"
answer="$(head -n "$n" "$STUB_DIR/$kind" | tail -n 1)"
if [ "$answer" = FAIL ]; then
  echo "curl: (22) The requested URL returned error: 502" >&2
  exit 22
fi
[ "$kind" = POST ] || printf '{"jobs":[{"name":"%s","status":"%s"}]}' "${JOB_NAME:-ios}" "$answer"
STUB
cat >"$T/bin/sleep" <<'STUB'
#!/usr/bin/env bash
echo "$1" >>"$STUB_DIR/sleeps.log"
STUB
chmod +x "$T/bin/curl" "$T/bin/sleep"

TOKEN_VALUE=not-a-real-one
CANCEL=https://api.example.invalid/repos/o/r/actions/runs/42/cancel

# run <what> <wanted exit> <wanted POSTs> <GET answers> <POST answers> [arguments...]
run() {
  local what="$1" wanted="$2" posts="$3" rc sent
  rm -f "$T"/*.log
  # shellcheck disable=SC2086 # split on purpose
  printf '%s\n' $4 >"$T/GET"
  # shellcheck disable=SC2086 # split on purpose
  printf '%s\n' $5 >"$T/POST"
  shift 5
  PATH="$T/bin:$PATH" STUB_DIR="$T" GITHUB_API_URL=https://api.example.invalid GITHUB_REPOSITORY=o/r \
    GITHUB_RUN_ID=42 TOKEN="$TOKEN_VALUE" bash "$SCRIPT" "$@" >"$T/out.log" 2>&1
  rc=$?
  sent="$(grep -c POST "$T/order.log")"
  if [ "$rc" -eq "$wanted" ] && [ "$sent" -eq "$posts" ]; then
    ok "$what"
  else
    fail "$what: exit $rc (wanted $wanted), $sent cancel requests (wanted $posts); $(cat "$T/out.log")"
  fi
}
says() {
  if grep -q -- "$1" "$T/out.log"; then ok "  says: $1"; else fail "  does not say '$1': $(cat "$T/out.log")"; fi
}

run 'waiting: cancels the run' 0 1 queued ok
says '::notice::'
if grep -qxF "$CANCEL" "$T/args.log"; then ok '  this run'; else fail "  the address: $(cat "$T/args.log")"; fi
if grep -qF "$TOKEN_VALUE" "$T/args.log" "$T/out.log"; then fail '  the token shows'; else ok '  the token is in no argument and no output'; fi
if [ "$(grep -cxF "Authorization: Bearer $TOKEN_VALUE" "$T/stdin.log")" -eq 2 ]; then ok '  the token goes in on stdin'; else fail '  the token on stdin'; fi

# A job list without the job.
JOB_NAME=other run 'absent: cancels the run' 0 1 queued ok

run 'shooting: leaves the run alone' 0 0 in_progress ok
run 'done: leaves the run alone' 0 0 completed ok
run '--wait: a Mac that takes the job in time' 0 0 'queued queued in_progress' ok --wait 120
run '--wait: cancels after the time' 0 1 queued ok --wait 20

run 'unknown at first, then waiting: cancels' 0 1 'FAIL FAIL FAIL queued' ok
run 'unknown at first, then shooting: leaves it alone' 0 0 'FAIL FAIL FAIL in_progress' ok
run 'unknown to the end: fails and never cancels' 1 0 FAIL ok
says '::error::.*by hand'
if [ "$(grep -cx 20 "$T/sleeps.log")" -ge 6 ]; then ok '  after some minutes'; else fail "  sleeps: $(tr '\n' ' ' <"$T/sleeps.log")"; fi

run 'a cancel request that fails is sent again' 0 3 queued 'FAIL FAIL ok'
if [ "$(tr '\n' ' ' <"$T/order.log")" = 'GET POST GET POST GET POST ' ]; then
  ok '  after asking for the state each time'
else
  fail "  order: $(tr '\n' ' ' <"$T/order.log")"
fi
run 'a cancel request fails and the Mac takes the job: leaves it alone' 0 1 'queued in_progress' FAIL
run 'cancel requests that keep failing: fails' 1 8 queued FAIL
says '::error::.*by hand'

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
