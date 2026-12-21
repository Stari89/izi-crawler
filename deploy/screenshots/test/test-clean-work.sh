#!/usr/bin/env bash
# Tests deploy/screenshots/clean-work.sh on real folders and modes. Run it as a non-root user on Linux (as
# root every mode check passes trivially; the "cannot remove" case is skipped then).
# shellcheck disable=SC2015 # `cond && ok || fail`: ok never fails
set -uo pipefail

if [ "$(uname -s)" != Linux ]; then
  echo "skip: needs Linux file modes (run it in ubuntu:24.04 as a non-root user)"
  exit 0
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../clean-work.sh"

T="$(mktemp -d)"
cleanup() {
  chmod -R u+rwX "$T" 2>/dev/null
  rm -rf "$T"
}
trap cleanup EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }
mode() { stat -c %a "$1"; }

# Outside the trees: a file and a folder that links point at. Neither may change.
OUT="$T/outside"
mkdir -p "$OUT/dir"
echo secret >"$OUT/file"
echo inner >"$OUT/dir/inner"
chmod 600 "$OUT/file"
chmod 500 "$OUT/dir"

# A tree as a hostile container could leave it: folders 000 and 555 (nested), files inside them, links
# pointing outside.
W="$T/work"
mkdir -p "$W/a/b/c" "$W/locked/deep" "$W/ro"
echo x >"$W/a/b/c/f"
echo y >"$W/locked/deep/g"
echo z >"$W/ro/h"
ln -s "$OUT/file" "$W/a/link-to-file"
ln -s "$OUT/dir" "$W/ro/link-to-dir"
ln -s / "$W/link-to-root"
chmod 000 "$W/a/b/c" "$W/locked/deep"
chmod 555 "$W/ro" "$W/a/b"
chmod 000 "$W/locked"
chmod 555 "$W"

# A second folder, and a path that is itself a link to an outside folder.
W2="$T/work2"
mkdir -p "$W2/x"
chmod 000 "$W2/x"
LINK="$T/branch"
ln -s "$OUT/dir" "$LINK"

"$SCRIPT" "$W" "$W2" "$LINK" "$T/never-existed" >"$T/log" 2>&1
rc=$?
[ "$rc" -eq 0 ] && ok "exit 0" || fail "exit $rc, wanted 0: $(cat "$T/log")"
[ ! -e "$W" ] && [ ! -L "$W" ] && ok "the 000/555 tree is gone" || fail "the tree is still there"
[ ! -e "$W2" ] && ok "the second folder is gone" || fail "the second folder is still there"
[ ! -L "$LINK" ] && ok "a path that is a link is removed" || fail "the link is still there"
[ "$(cat "$OUT/file" 2>/dev/null)" = secret ] && [ "$(mode "$OUT/file")" = 600 ] && ok "a linked file is untouched" ||
  fail "the linked file changed ($(mode "$OUT/file"))"
[ "$(mode "$OUT/dir")" = 500 ] && ok "a linked folder's mode is untouched" || fail "the linked folder's mode is $(mode "$OUT/dir")"
[ "$(cat "$OUT/dir/inner" 2>/dev/null)" = inner ] && ok "a linked folder's contents are untouched" ||
  fail "the linked folder's contents changed"
[ -d / ] && [ -d "$T" ] && ok "a link to / did not reach /" || fail "outside folders changed"

# bad arguments: exit 2, nothing removed
mkdir -p "$T/keep"
bad() {
  local why="$1"
  shift
  "$SCRIPT" "$@" >"$T/log" 2>&1
  local rc=$?
  if [ "$rc" -eq 2 ] && [ -d "$T/keep" ]; then ok "$why"; else fail "$why (exit $rc)"; fi
}
bad "no arguments"
bad "a relative path" "$T/keep" keep
bad "/" "$T/keep" /
bad "/ spelled //" "$T/keep" //
bad "/ spelled /tmp/.." "$T/keep" /tmp/..

# a path that cannot be removed: exit 1, named
if [ "$(id -u)" -ne 0 ]; then
  mkdir -p "$T/parent/stuck"
  chmod 555 "$T/parent"
  "$SCRIPT" "$T/parent/stuck" >"$T/log" 2>&1
  rc=$?
  [ "$rc" -eq 1 ] && grep -qF "could not remove $T/parent/stuck" "$T/log" && ok "a folder that stays gives exit 1 and its name" ||
    fail "stuck folder: exit $rc, log: $(cat "$T/log")"
  chmod 755 "$T/parent"
else
  echo "skip: running as root, so nothing is unremovable"
fi

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
