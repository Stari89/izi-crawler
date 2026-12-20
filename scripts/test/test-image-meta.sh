#!/usr/bin/env bash
# Tests scripts/image-meta.sh: the version and tag rules for the image jobs in CI.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../image-meta.sh"
SHA=1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d
failures=0

pass() { echo "ok   - $*"; }
fail() { echo "FAIL - $*" >&2; failures=$((failures + 1)); }

# run_meta <expected output> <description> [VAR=value ...]
run_meta() {
  local expected="$1" desc="$2" out
  shift 2
  out="$(env -i PATH="$PATH" IMAGE=x/web SHA="$SHA" "$@" bash "$SCRIPT" 2>&1)"
  if [ "$out" = "$expected" ]; then pass "$desc"; else
    fail "$desc"
    printf 'expected:\n%s\ngot:\n%s\n' "$expected" "$out" >&2
  fi
}

run_meta "version=sha-1a2b3c4
smoke_tag=x/web:sha-1a2b3c4
tags<<EOF
x/web:sha-1a2b3c4
x/web:main
EOF" "main: sha tag and main tag" REF=refs/heads/main REF_NAME=main

run_meta "version=v1.2.3
smoke_tag=x/web:v1.2.3
tags<<EOF
x/web:v1.2.3
EOF" "tag push: only the version tag" REF=refs/tags/v1.2.3 REF_NAME=v1.2.3

run_meta "version=pr-7
smoke_tag=x/web:sha-1a2b3c4
tags<<EOF
x/web:sha-1a2b3c4
EOF" "pull request: pr-N version, sha tag" REF=refs/pull/7/merge REF_NAME=7/merge PR_NUMBER=7

if env -i PATH="$PATH" SHA="$SHA" REF=refs/heads/main bash "$SCRIPT" >/dev/null 2>&1; then
  fail "missing IMAGE exits non-zero"; else pass "missing IMAGE exits non-zero"; fi
if env -i PATH="$PATH" IMAGE=x/web REF=refs/heads/main bash "$SCRIPT" >/dev/null 2>&1; then
  fail "missing SHA exits non-zero"; else pass "missing SHA exits non-zero"; fi

[ "$failures" -eq 0 ] || { echo "$failures failure(s)" >&2; exit 1; }
echo "all passed"
