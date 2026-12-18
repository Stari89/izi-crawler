#!/usr/bin/env bash
# Tests deploy/mac/build-ios.sh with stub npm, eas and plutil in a fake repo. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../build-ios.sh"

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

TOKEN="tok-SECRET-1234567890"
REPO="$T/repo"
OUT="dist/ios/app.tar.gz"
mkdir -p "$REPO/apps/mobile"
echo '{}' >"$REPO/package.json"
echo '{}' >"$REPO/apps/mobile/package.json"

# npm records whether it saw EXPO_TOKEN. eas records its argv and env, then writes a tar.gz holding
# Izi.app/Info.plist with the version from APP_VERSION (or STUB_PLIST_VERSION), unless told to fail
# (STUB_FAIL) or write nothing (STUB_NOOUT). plutil prints the version stored in the fake plist.
cat >"$T/npm" <<'EOF'
#!/usr/bin/env bash
printf 'token=%s\n' "${EXPO_TOKEN:-}" >"$STUB_NPM"
EOF
cat >"$T/eas" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" >"$STUB_EAS"
printf 'cwd=%s\ntoken=%s\nversion=%s\nworkdir=%s\n' "$(pwd)" "${EXPO_TOKEN:-}" "${APP_VERSION:-}" "${EAS_LOCAL_BUILD_WORKINGDIR:-}" >>"$STUB_EAS"
[ -n "${STUB_FAIL:-}" ] && exit 1
[ -n "${STUB_NOOUT:-}" ] && exit 0
while [ "$1" != --output ]; do shift; done
out="$2"
d="$(mktemp -d)"
mkdir -p "$d/Izi.app"
printf '%s' "${STUB_PLIST_VERSION-$APP_VERSION}" >"$d/Izi.app/Info.plist"
tar -czf "$out" -C "$d" Izi.app
rm -rf "$d"
EOF
cat >"$T/plutil" <<'EOF'
#!/usr/bin/env bash
cat "${@: -1}"
EOF
chmod +x "$T/npm" "$T/eas" "$T/plutil"

run() {
  (cd "$REPO" && IZI_NPM="$T/npm" IZI_EAS="$T/eas" IZI_PLUTIL="$T/plutil" STUB_NPM="$T/npm.log" STUB_EAS="$T/eas.log" \
    EXPO_TOKEN="${RUN_TOKEN-$TOKEN}" EAS_PROJECT_ID="${RUN_PROJECT-proj}" bash "$SCRIPT" "$@") >"$T/out" 2>&1
}

# Bad arguments and missing env exit 2 before anything runs.
for args in "prod 0.1.0 $OUT" "staging 0.1 $OUT" "staging v0.1.0 $OUT" "staging 0.1.0 /abs.tar.gz" "staging 0.1.0 ../x.tar.gz" "staging 0.1.0 -x"; do
  rm -f "$T/npm.log"
  # shellcheck disable=SC2086 # split on purpose
  run $args
  rc=$?
  if [ "$rc" -eq 2 ] && [ ! -f "$T/npm.log" ]; then ok "rejects: $args"; else fail "args '$args' gave rc $rc (or ran npm)"; fi
done
RUN_TOKEN="" run staging 0.1.0 "$OUT"
[ $? -eq 2 ] && ok "requires EXPO_TOKEN" || fail "ran without EXPO_TOKEN"
RUN_PROJECT="" run staging 0.1.0 "$OUT"
[ $? -eq 2 ] && ok "requires EAS_PROJECT_ID" || fail "ran without EAS_PROJECT_ID"

# A good build: simulator profile, output path, npm without the token, eas with it, temp workdir removed.
if run staging 0.1.1-25-gf1ff2b0 "$OUT"; then ok "staging build succeeds"; else fail "staging build failed: $(cat "$T/out")"; fi
[ -s "$REPO/$OUT" ] && ok "writes the output" || fail "no output at $OUT"
grep -qx 'token=' "$T/npm.log" && ok "npm ci runs without EXPO_TOKEN" || fail "npm saw the token"
grep -qx -- '--profile' "$T/eas.log" && grep -qx 'staging-simulator' "$T/eas.log" && ok "uses the staging-simulator profile" || fail "wrong profile: $(cat "$T/eas.log")"
grep -qx 'ios' "$T/eas.log" && grep -qx -- '--local' "$T/eas.log" && ok "local iOS build" || fail "not a local iOS build"
grep -qx "token=$TOKEN" "$T/eas.log" && ok "eas gets EXPO_TOKEN" || fail "eas did not get the token"
grep -qx 'version=0.1.1-25-gf1ff2b0' "$T/eas.log" && ok "eas gets APP_VERSION" || fail "APP_VERSION not passed"
grep -q "cwd=.*/apps/mobile$" "$T/eas.log" && ok "eas runs in apps/mobile" || fail "eas ran in the wrong folder"
workdir="$(sed -n 's/^workdir=//p' "$T/eas.log")"
[ -n "$workdir" ] && [ ! -e "$workdir" ] && ok "removes the eas working dir" || fail "working dir '$workdir' left behind"
grep -q "$TOKEN" "$T/out" && fail "the token appears in the output" || ok "the token stays out of the output"

run beta 0.2.0 "$OUT"
grep -qx 'beta-simulator' "$T/eas.log" && ok "uses the beta-simulator profile" || fail "beta used the wrong profile"

# Failures: eas fails, no output, wrong version in the app. A wrong-version output is removed.
STUB_FAIL=1 run staging 0.1.0 "$OUT"
[ $? -ne 0 ] && ok "fails when eas fails" || fail "succeeded although eas failed"
STUB_NOOUT=1 run staging 0.1.0 "$OUT"
[ $? -eq 1 ] && ok "fails when the output is missing" || fail "succeeded without output"
STUB_PLIST_VERSION=9.9.9 run staging 0.1.0 "$OUT"
rc=$?
if [ "$rc" -eq 1 ] && [ ! -e "$REPO/$OUT" ]; then ok "rejects and removes an app with the wrong version"; else fail "wrong version gave rc $rc or kept the file"; fi

echo
if [ "$FAILS" -eq 0 ]; then
  echo "all passed"
else
  echo "$FAILS failed"
  exit 1
fi
