#!/usr/bin/env bash
# Usage: ios-job-state.sh [--wait <seconds>]
# Prints one word: how this run's job "ios" stands. For the "publish" job of the Screenshots workflow, which
# cannot need the iOS job: it would wait for a Mac that is off.
#   waiting   no runner took it yet      shooting  it runs      done  it ended, well or not
#   absent    the run has no such job    unknown   GitHub gave no usable answer three times
# With --wait it asks again every 10 s for that long while the answer is waiting. Always exits 0 with a word
# (2 on bad arguments); treat unknown as shooting, so that nothing is cancelled on a guess.
# Env: GITHUB_API_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID (the runner sets them), TOKEN (actions: read).
set -euo pipefail

usage() {
  echo "usage: ios-job-state.sh [--wait <seconds>]" >&2
  exit 2
}

wait_s=0
if [ "$#" -gt 0 ]; then
  [ "$#" -eq 2 ] && [ "$1" = --wait ] && [[ "$2" =~ ^[0-9]{1,4}$ ]] || usage
  wait_s=$((10#$2))
fi

url="$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/jobs?per_page=100"

# The token goes in on stdin (printf is the shell's own), so it is in no process's arguments.
ask() {
  printf 'Authorization: Bearer %s\n' "$TOKEN" |
    curl -fsS --max-time 10 -H @- -H 'Accept: application/vnd.github+json' "$url" |
    jq -r '[.jobs[] | select(.name == "ios") | .status][0] // "absent"' | tr -d '\r'
}

state() {
  local tries status
  for tries in 1 2 3; do
    [ "$tries" -eq 1 ] || sleep 2
    if status="$(ask)"; then
      case "$status" in
        queued | waiting) echo waiting ;;
        in_progress) echo shooting ;;
        completed) echo 'done' ;;
        absent) echo absent ;;
        *) echo unknown ;;
      esac
      return
    fi
  done
  echo unknown
}

word="$(state)"
waited=0
while [ "$word" = waiting ] && [ "$waited" -lt "$wait_s" ]; do
  sleep 10
  waited=$((waited + 10))
  word="$(state)"
done
echo "$word"
