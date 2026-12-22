#!/usr/bin/env bash
# Tests deploy/screenshots/lane-reasons.sh. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../lane-reasons.sh"

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# gives <what> <wanted output> <arguments...>
gives() {
  local what="$1" wanted="$2" out rc
  shift 2
  out="$(bash "$SCRIPT" "$@" 2>&1)"
  rc=$?
  if [ "$rc" -eq 0 ] && [ "$out" = "$wanted" ]; then ok "$what"; else fail "$what: rc=$rc '$out'"; fi
}

FAILED='the lane failed before it shot anything'
STOPPED='the lane was stopped before it shot anything'
MAC_OFF='the Mac did not take the job: it is off or busy'

gives 'a failed lane' "--reason=web=$FAILED" web=failure
gives 'a stopped lane' "--reason=android=$STOPPED" android=cancelled
gives 'no reason for a lane that ended well, was switched off or has no result' '' web=success android=skipped ios=
gives 'a job state: waiting' "--reason=ios=$MAC_OFF" ios=waiting
gives 'a job state: absent' "--reason=ios=$MAC_OFF" ios=absent
gives 'a job state: shooting' '--reason=ios=still being shot: this page is replaced when it ends' ios=shooting
gives 'a job state: unknown' '--reason=ios=not known: GitHub did not say how the iOS job stands' ios=unknown
gives 'a job state: done' "--reason=ios=$FAILED" ios='done'
gives 'a job state: off' '' ios=off
gives 'several lanes, in the order given' "--reason=web=$FAILED
--reason=android=$STOPPED
--reason=ios=$MAC_OFF" web=failure android=cancelled ios=waiting

# build-page.mjs refuses a reason longer than 80 characters.
long=0
for word in failure cancelled waiting shooting unknown 'done'; do
  text="$(bash "$SCRIPT" "ios=$word")"
  text="${text#--reason=ios=}"
  if [ -z "$text" ] || [ "${#text}" -gt 80 ]; then
    fail "ios=$word: ${#text} characters"
    long=1
  fi
done
[ "$long" -eq 1 ] || ok 'every reason has 1 to 80 characters'

for argument in web windows=failure web=broken 'web=failure x' ''; do
  out="$(bash "$SCRIPT" "$argument" 2>/dev/null)"
  rc=$?
  if [ "$rc" -eq 2 ] && [ -z "$out" ]; then ok "refuses '$argument'"; else fail "'$argument': exit $rc, '$out'"; fi
done

[ "$FAILS" -eq 0 ] || {
  echo "$FAILS failed"
  exit 1
}
echo "all passed"
