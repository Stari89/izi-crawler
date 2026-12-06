#!/usr/bin/env bash
# Tests deploy/builder/resolve-version.sh against a temp git repo (tags v0.1.0, v0.1.1, then 2 commits)
# and a temp IZI_ROOT whose staging history holds v0.1.0 only. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../resolve-version.sh"

T="$(mktemp -d)"
cleanup() {
  cd /
  rm -rf "$T"
}
trap cleanup EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# Local identity and no signing, so the test never depends on or alters the user's git config.
g() { git -C "$T/repo" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false -c tag.gpgsign=false "$@"; }
mkdir -p "$T/repo" "$T/root/www/status"
g init -q
g commit -q --allow-empty -m one
g tag v0.1.0
g commit -q --allow-empty -m two
g tag v0.1.1
g commit -q --allow-empty -m three
# Stray non-release tags after v0.1.1 must not be picked by describe.
g tag v0.2.0-rc1
g commit -q --allow-empty -m four
g tag v1.0.0.1
echo '[{"version":"v0.1.0"}]' >"$T/root/www/status/staging-history.json"

# run <profile> <ref>: sets OUT, ERR, RC.
run() {
  OUT="$(cd "${REPO:-$T/repo}" && IZI_ROOT="$T/root" bash "$SCRIPT" "$@" 2>"$T/err")"
  RC=$?
  ERR="$(cat "$T/err")"
}

expect_ok() { # <want-regex> <profile> <ref>
  local want="$1"
  shift
  run "$@"
  if [ "$RC" -eq 0 ] && [[ "$OUT" =~ $want ]]; then ok "$* -> $OUT"; else fail "$* -> rc=$RC out='$OUT' err='$ERR'"; fi
}

expect_refused() { # <profile> <ref> [stderr-regex]
  local want="${3:-.}"
  run "$1" "$2"
  if [ "$RC" -eq 2 ] && [ -z "$OUT" ] && [[ "$ERR" =~ $want ]]; then ok "$1 $2 refused"; else fail "$1 $2 -> rc=$RC out='$OUT' err='$ERR'"; fi
}

expect_ok '^0\.1\.1-2-g[0-9a-f]{7}$' staging refs/heads/main
expect_ok '^0\.1\.1$' staging refs/tags/v0.1.1
expect_ok '^0\.1\.0$' beta refs/tags/v0.1.0
expect_refused beta refs/tags/v0.1.1 staging
expect_refused beta refs/heads/main
expect_refused staging refs/heads/feature/x
expect_refused staging refs/tags/v1
expect_refused staging refs/tags/foo
expect_refused dev refs/heads/main

# main exactly on a tag gives the bare version.
g checkout -q --detach v0.1.1
g branch -q -f main HEAD
g checkout -q main
expect_ok '^0\.1\.1$' staging refs/heads/main
g checkout -q --detach main

# Missing and corrupt history files.
rm "$T/root/www/status/staging-history.json"
expect_refused beta refs/tags/v0.1.0 staging
echo 'not json' >"$T/root/www/status/staging-history.json"
expect_refused beta refs/tags/v0.1.0 staging

# No v* tag at all: refused.
mkdir "$T/bare"
git -C "$T/bare" init -q
git -C "$T/bare" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m one
REPO="$T/bare" expect_refused staging refs/heads/main

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
