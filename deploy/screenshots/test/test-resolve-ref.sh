#!/usr/bin/env bash
# Tests deploy/screenshots/resolve-ref.sh against a bare repo in a temp dir. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../resolve-ref.sh"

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

export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
git init -q --bare "$T/remote.git"
git init -q "$T/work"
git -C "$T/work" config core.autocrlf false
cd "$T/work" || exit 1
commit() {
  echo "$1" >f
  git add f
  git commit -q -m "$1"
  git rev-parse HEAD
}
commit main >/dev/null
git branch -M main
FEATURE="$(commit feature)"
git branch feature/a-b
LIGHT="$(commit light)"
git tag v0.1.0
ANNOT="$(commit annotated)"
git tag -a v0.2.0 -m annotated
ABC="$(commit abc)"
git branch abc1234
git push -q "$T/remote.git" main feature/a-b abc1234 v0.1.0 v0.2.0 2>/dev/null
cd "$HERE" || exit 1
REMOTE="$T/remote.git"

# resolve <ref>: sets OUT, ERR, RC.
resolve() {
  OUT="$(bash "$SCRIPT" "$1" "$REMOTE" 2>"$T/err")"
  RC=$?
  ERR="$(cat "$T/err")"
}

expect_commit() {
  resolve "$1"
  if [ "$RC" -eq 0 ] && [ "$OUT" = "$2" ]; then ok "$1 -> $2"; else fail "$1: rc=$RC out='$OUT' err='$ERR' (wanted $2)"; fi
}

expect_refused() {
  resolve "$1"
  if [ "$RC" -ne 2 ]; then fail "'$1': exit $RC, wanted 2"; return; fi
  if [ -n "$OUT" ]; then fail "'$1': stdout not empty: '$OUT'"; return; fi
  case "$ERR" in "error: "*) ;; *) fail "'$1': stderr is not an error: '$ERR'"; return ;; esac
  if [ -n "${2:-}" ] && [[ "$ERR" != *"$2"* ]]; then fail "'$1': stderr lacks '$2': '$ERR'"; return; fi
  ok "'$1' refused"
}

expect_commit feature/a-b "$FEATURE"
expect_commit v0.1.0 "$LIGHT"
expect_commit v0.2.0 "$ANNOT"
expect_commit abc1234 "$ABC"
expect_commit main "$ABC"

# A name that is both a branch and a tag: the branch wins.
(cd "$T/work" && git tag dual "$LIGHT" && git branch dual "$FEATURE" && git push -q "$REMOTE" refs/heads/dual:refs/heads/dual refs/tags/dual:refs/tags/dual 2>/dev/null)
expect_commit dual "$FEATURE"

# A default remote of origin.
(cd "$T/work" && git remote add origin "$REMOTE")
OUT="$(cd "$T/work" && bash "$SCRIPT" v0.1.0 2>/dev/null)"
if [ "$OUT" = "$LIGHT" ]; then ok "remote defaults to origin"; else fail "default remote: '$OUT'"; fi

expect_refused "$FEATURE" "commit ids are not accepted"
expect_refused "$(echo "$FEATURE" | cut -c1-7)" "not a branch or tag"
expect_refused ../x
expect_refused -x
expect_refused a..b
expect_refused a//b
expect_refused feature/
expect_refused feature.lock
expect_refused ""
expect_refused no-such-branch "'no-such-branch' is not a branch or tag of this repo (commit ids are not accepted)"
expect_refused 'a b'
expect_refused 'a;b'

[ "$FAILS" -eq 0 ] || {
  echo "$FAILS failed"
  exit 1
}
echo "all passed"
