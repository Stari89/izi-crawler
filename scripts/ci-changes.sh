#!/usr/bin/env bash
# Says which CI jobs a pull request needs, from the paths it changes, in the format of
# $GITHUB_OUTPUT: scripts/ci-changes.sh < changed-paths >> "$GITHUB_OUTPUT"
# Reads one path per line on stdin (a renamed file with both its names) and prints three lines:
#   check   the app's own checks and both image jobs: anything but docs changed
#   deploy  the deploy-scripts job: the deploy tooling, or what its rehearsals run, changed
#   shots   the slow tests of the screenshot shooters: the screenshot tooling changed
# When in doubt everything runs: no paths at all, or a list so long it may have been cut short.
set -euo pipefail

# The API that lists a pull request's files stops at 3000.
LIST_LIMIT=3000

check=false
deploy=false
shots=false
count=0

while IFS= read -r path || [ -n "$path" ]; do
  path="${path%$'\r'}"
  [ -n "$path" ] || continue
  count=$((count + 1))

  case "$path" in
    docs/* | *.md) ;;
    *) check=true ;;
  esac

  # The rehearsals start the real stack from both images, run the migrations and wait for the
  # API's health, so they also depend on what the images are built from and on how the API starts.
  case "$path" in
    *.md) ;;
    deploy/* | scripts/* | .github/workflows/ci.yml) deploy=true ;;
    apps/api/Dockerfile | apps/mobile/Dockerfile | apps/mobile/docker/* | .dockerignore) deploy=true ;;
    apps/api/src/main.ts | apps/api/src/config/* | apps/api/src/database/* | apps/api/src/health/*) deploy=true ;;
    package-lock.json | .nvmrc) deploy=true ;;
  esac

  case "$path" in
    *.md) ;;
    deploy/screenshots/* | .github/workflows/ci.yml) shots=true ;;
    package.json | .nvmrc) shots=true ;;
  esac
done

if [ "$count" -eq 0 ] || [ "$count" -ge "$LIST_LIMIT" ]; then
  check=true
  deploy=true
  shots=true
fi

echo "check=$check"
echo "deploy=$deploy"
echo "shots=$shots"
