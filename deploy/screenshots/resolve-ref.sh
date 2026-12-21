#!/usr/bin/env bash
# Usage: resolve-ref.sh <ref> [remote]    (remote defaults to origin)
# Prints the 40-hex commit of a branch or tag name of the remote, exit 0. A branch wins over a tag; an
# annotated tag gives its peeled commit. Anything else (commit ids included) exits 2 with 'error: ...'.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"

ref="${1-}"
remote="${2:-origin}"

die() {
  echo "error: $*" >&2
  exit 2
}

valid_ref_name "$ref" || die "'$ref' is not a valid branch or tag name"

# ls-remote prints '<sha> <refname>' lines. A failure to reach the remote is its own error.
listing="$(git ls-remote "$remote" "refs/heads/$ref" "refs/tags/$ref" "refs/tags/$ref^{}")" ||
  die "could not list the refs of '$remote'"

branch="" tag="" peeled=""
while read -r sha name; do
  case "$name" in
    "refs/heads/$ref") branch="$sha" ;;
    "refs/tags/$ref") tag="$sha" ;;
    "refs/tags/$ref^{}") peeled="$sha" ;;
  esac
done <<<"$listing"

if [ -n "$branch" ]; then
  echo "$branch"
elif [ -n "$peeled" ]; then
  echo "$peeled"
elif [ -n "$tag" ]; then
  echo "$tag"
else
  die "'$ref' is not a branch or tag of this repo (commit ids are not accepted)"
fi
