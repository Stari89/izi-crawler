#!/usr/bin/env bash
# Usage: end-without-ios.sh [--wait <seconds>]
# Cancels this run when no Mac took its job "ios": the run would wait for one for hours and hold up the next
# run. For the last job of the Screenshots workflow. Exit 0 when the run was cancelled or needs no cancel, 1
# when that could not be settled (someone may have to cancel the run by hand), 2 on bad arguments.
# - Only a job that surely waits (or is missing) leads to a cancel, and the state is asked again right before
#   every cancel request: a Mac that has taken the job is left alone.
# - --wait gives a Mac that long to take the job first.
# - When GitHub does not say, or refuses the cancel, it starts over 20 s later, 8 times in all.
# Env: as ios-job-state.sh; TOKEN also needs actions: write.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROUNDS=8
PAUSE_S=20

if [ "$#" -gt 0 ]; then
  [ "$#" -eq 2 ] && [ "$1" = --wait ] && [[ "$2" =~ ^[0-9]{1,4}$ ]] || {
    echo "usage: end-without-ios.sh [--wait <seconds>]" >&2
    exit 2
  }
fi

# The token goes in on stdin, so it is in no process's arguments.
cancel() {
  printf 'Authorization: Bearer %s\n' "$TOKEN" |
    curl -fsS --max-time 30 -o /dev/null -X POST -H @- -H 'Accept: application/vnd.github+json' \
      "$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/cancel"
}

for ((round = 1; round <= ROUNDS; round++)); do
  if [ "$round" -eq 1 ]; then
    state="$("$here/ios-job-state.sh" "$@")" || state=unknown
  else
    sleep "$PAUSE_S"
    state="$("$here/ios-job-state.sh")" || state=unknown
  fi
  case "$state" in
    shooting | 'done')
      echo "The iOS job is $state: nothing to cancel."
      exit 0
      ;;
    waiting | absent)
      if cancel; then
        echo "::notice::the Mac did not take the iOS job (it is off or busy), so this run is cancelled; its page, if there was anything to show, is out"
        exit 0
      fi
      echo "GitHub did not take the cancel request (round $round of $ROUNDS)"
      ;;
    *) echo "GitHub did not say how the iOS job stands (round $round of $ROUNDS)" ;;
  esac
done
echo "::error::could not settle whether this run still waits for the Mac: if its ios job is queued, cancel the run by hand, or the next run has to wait"
exit 1
