#!/usr/bin/env bash
# Tests scripts/ci-changes.sh: which CI jobs a pull request needs, from the paths it changes.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../ci-changes.sh"
failures=0

pass() { echo "ok   - $*"; }
fail() { echo "FAIL - $*" >&2; failures=$((failures + 1)); }

# needs <check> <deploy> <shots> <description> [path ...]
needs() {
  local expected="check=$1
deploy=$2
shots=$3" desc="$4" out
  shift 4
  out="$(printf '%s\n' "$@" | bash "$SCRIPT" 2>&1)"
  if [ "$out" = "$expected" ]; then pass "$desc"; else
    fail "$desc"
    printf 'expected:\n%s\ngot:\n%s\n' "$expected" "$out" >&2
  fi
}

needs false false false "docs only: nothing runs" docs/spec.md docs/prototype/screens.html CLAUDE.md
needs false false false "a README under deploy is docs" deploy/README.md apps/mobile/README.md
needs true false false "the app: its checks and the images" apps/mobile/src/app/index.tsx docs/roadmap.md
needs true false false "the API's own code" apps/api/src/crawls/crawls.service.ts packages/shared/src/index.ts
needs true false false "the dev list is read by the quick tests, which always run" apps/mobile/src/dev/screen-list.ts
needs true true false "a migration: the rehearsals run it" apps/api/src/database/migrations/1700000000000-Thing.ts
needs true true false "the API's settings: the rehearsals start it" apps/api/src/config/env.schema.ts
needs true true false "how the API starts and says it is healthy" apps/api/src/main.ts apps/api/src/health/health.service.ts
needs true true false "a Dockerfile" apps/mobile/Dockerfile
needs true true false "the web image's Caddyfile" apps/mobile/docker/Caddyfile
needs true true false "the lockfile: both images install from it" package-lock.json
needs true true false "a deploy script" deploy/scripts/deploy.sh
needs true true false "a script of the repo" scripts/image-meta.sh
needs true true true "the screenshot tooling" deploy/screenshots/lib/png.mjs
needs true false true "the root package.json holds the test scripts" package.json
needs true true true "the Node version" .nvmrc
needs true true true "this workflow" .github/workflows/ci.yml
needs true false false "another workflow" .github/workflows/screenshots.yml
needs true true false "a file moved out of deploy: its old name counts" apps/mobile/e2e/serve.mjs deploy/old-place/serve.mjs

out="$(printf '' | bash "$SCRIPT" 2>&1)"
if [ "$out" = "check=true
deploy=true
shots=true" ]; then pass "no paths at all: everything runs"; else fail "no paths at all: everything runs (got: $out)"; fi

out="$(printf 'docs/a.md\r\ndocs/b.md' | bash "$SCRIPT" 2>&1)"
if [ "$out" = "check=false
deploy=false
shots=false" ]; then pass "Windows line ends and no last newline"; else fail "Windows line ends and no last newline (got: $out)"; fi

out="$(for i in $(seq 1 3000); do echo "docs/page-$i.md"; done | bash "$SCRIPT" 2>&1)"
if [ "$out" = "check=true
deploy=true
shots=true" ]; then pass "a list as long as the API's limit may be cut short: everything runs"; else
  fail "a list as long as the API's limit: everything runs (got: $out)"
fi

out="$(for i in $(seq 1 2999); do echo "docs/page-$i.md"; done | bash "$SCRIPT" 2>&1)"
if [ "$out" = "check=false
deploy=false
shots=false" ]; then pass "one under the limit is a whole list"; else fail "one under the limit is a whole list (got: $out)"; fi

if [ "$failures" -gt 0 ]; then
  echo "$failures test(s) failed" >&2
  exit 1
fi
echo "all tests passed"
