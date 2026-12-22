#!/usr/bin/env bash
# Usage: lane-reasons.sh <lane>=<word>...
# Prints one --reason=<lane>=<text> line for build-page.mjs per lane that may have left no screenshots, in
# fixed words, never text from the branch. <lane> is web, android or ios. <word> is GitHub's result for the
# lane's job (success, failure, cancelled, skipped or empty) or, for a job that may still run, a word of
# ios-job-state.sh (or off, for a lane that was not chosen). A lane without a reason prints nothing. Exit 2 on
# anything else.
set -euo pipefail

lines=()
for argument in "$@"; do
  lane="${argument%%=*}"
  case "$argument" in
    web=* | android=* | ios=*) ;;
    *)
      echo "error: lane-reasons.sh takes <lane>=<word>, not '$argument'" >&2
      exit 2
      ;;
  esac
  case "${argument#*=}" in
    '' | success | skipped | off) continue ;;
    # done: the page shows a reason only for a lane that left no results.
    failure | 'done') text='the lane failed before it shot anything' ;;
    cancelled) text='the lane was stopped before it shot anything' ;;
    waiting | absent) text='the Mac did not take the job: it is off or busy' ;;
    shooting) text='still being shot: this page is replaced when it ends' ;;
    unknown) text='not known: GitHub did not say how the iOS job stands' ;;
    *)
      echo "error: lane-reasons.sh does not know the word in '$argument'" >&2
      exit 2
      ;;
  esac
  lines+=("--reason=$lane=$text")
done
[ "${#lines[@]}" -eq 0 ] || printf '%s\n' "${lines[@]}"
