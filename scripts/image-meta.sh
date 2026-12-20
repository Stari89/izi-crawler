#!/usr/bin/env bash
# Prints the version and tags of an image build in the format of $GITHUB_OUTPUT, so both image
# jobs share one set of rules: scripts/image-meta.sh >> "$GITHUB_OUTPUT"
# Reads IMAGE, SHA, REF, REF_NAME and PR_NUMBER from the environment.
set -euo pipefail

: "${IMAGE:?IMAGE is required}"
: "${SHA:?SHA is required}"
REF="${REF:-}"
REF_NAME="${REF_NAME:-}"
PR_NUMBER="${PR_NUMBER:-}"

short="sha-${SHA::7}"
# A tag push publishes only vX.Y.Z: its build has a different APP_VERSION, so it must
# not overwrite the sha tag of the main build of the same commit.
case "$REF" in
  refs/tags/*)
    version="$REF_NAME"
    tags="$IMAGE:$REF_NAME"
    ;;
  refs/heads/main)
    version="$short"
    tags="$IMAGE:$short"$'\n'"$IMAGE:main"
    ;;
  *)
    version="pr-$PR_NUMBER"
    tags="$IMAGE:$short"
    ;;
esac
smoke_tag="${tags%%$'\n'*}"
{
  echo "version=$version"
  echo "smoke_tag=$smoke_tag"
  echo 'tags<<EOF'
  echo "$tags"
  echo 'EOF'
}
