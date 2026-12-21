#!/usr/bin/env bash
# Usage: clean-work.sh <dir>...
# Removes the given folders (absolute paths; a missing one is fine), even when what a container wrote in
# them has taken away the owner's permissions (folders 000 or 555): it first gives the owner rwx back on
# every folder in the tree (chmod -R ignores links inside the tree; a path that is itself a link is just
# removed, never followed). Exits 0 when every path is gone, 1 naming each one that is not, 2 on a bad
# argument (nothing is removed then).
set -euo pipefail

[ "$#" -ge 1 ] || {
  echo "usage: clean-work.sh <dir>..." >&2
  exit 2
}
for dir in "$@"; do
  case "$dir" in
    /*) ;;
    *)
      echo "error: '$dir' is not an absolute path" >&2
      exit 2
      ;;
  esac
  [ "$(cd / && realpath -m -- "$dir")" != / ] || {
    echo "error: refusing to remove /" >&2
    exit 2
  }
done

left=0
for dir in "$@"; do
  if [ -d "$dir" ] && [ ! -L "$dir" ]; then
    chmod -R u+rwX -- "$dir" 2>/dev/null || true
  fi
  rm -rf -- "$dir" 2>/dev/null || true
  if [ -e "$dir" ] || [ -L "$dir" ]; then
    echo "error: could not remove $dir" >&2
    left=1
  fi
done
exit "$left"
