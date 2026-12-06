#!/usr/bin/env bash
# Tests deploy/builder/build.sh with a stub docker (IZI_DOCKER) in a fake repo. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../build.sh"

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
ROOT="$T/root"
REPO="$T/repo"
ARGV="$T/argv"
SEEN="$T/seen"
CREDS="$REPO/apps/mobile/credentials.json"
OUT="dist/app.apk"

# The stub logs its argv (one per line), records what it saw of the checkout and env, then writes the
# APK unless told to fail (STUB_FAIL) or to skip it (STUB_NOAPK).
STUB="$T/docker"
cat >"$STUB" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" >"$STUB_ARGV"
{
  [ -f apps/mobile/credentials.json ] && echo "creds=present"
  [ "${EXPO_TOKEN:-}" = "$STUB_TOKEN" ] && echo "token=env"
  case "$(uname -s)" in MINGW* | MSYS*) ;; *) echo "mode=$(stat -c %a apps/mobile/credentials.json)" ;; esac
} >"$STUB_SEEN"
[ -n "${STUB_FAIL:-}" ] && exit 1
[ -n "${STUB_NOAPK:-}" ] && exit 0
mkdir -p "$(dirname "$STUB_OUT")"
printf 'apk' >"$STUB_OUT"
EOF
chmod +x "$STUB"

reset() {
  rm -rf "$ROOT" "$REPO" "$ARGV" "$SEEN"
  mkdir -p "$ROOT/android/keystore" "$REPO/apps/mobile"
  echo '{}' >"$REPO/package.json"
  echo '{}' >"$REPO/apps/mobile/package.json"
  printf 'jks' >"$ROOT/android/keystore/keystore.jks"
  echo '{"android":{}}' >"$ROOT/android/keystore/credentials.json"
}

# build [VAR=value ...] -- <args>: runs build.sh from the fake repo; sets ERR, RC.
build() {
  local envs=()
  while [ "$1" != "--" ]; do
    envs+=("$1")
    shift
  done
  shift
  (cd "$REPO" && env IZI_ROOT="$ROOT" IZI_DOCKER="$STUB" EXPO_TOKEN="$TOKEN" EAS_PROJECT_ID="proj-id" \
    STUB_ARGV="$ARGV" STUB_SEEN="$SEEN" STUB_TOKEN="$TOKEN" STUB_OUT="$REPO/$OUT" \
    ${envs[@]+"${envs[@]}"} bash "$SCRIPT" "$@") >"$T/out" 2>"$T/err"
  RC=$?
  ERR="$(cat "$T/out" "$T/err")"
}

has_arg_pair() { # <a> <b>: argv has <a> immediately followed by <b>
  awk -v a="$1" -v b="$2" 'prev == a && $0 == b { f = 1 } { prev = $0 } END { exit !f }' "$ARGV"
}

# 1. Success: docker argv, secrets by name only, credentials present during and gone after.
reset
build -- staging 0.1.0 3 "$OUT"
argv="$(cat "$ARGV" 2>/dev/null)"
if [ "$RC" -eq 0 ] && [ -s "$REPO/$OUT" ]; then ok "success exits 0 with the APK"; else fail "success rc=$RC err='$ERR'"; fi
if has_arg_pair -e EXPO_TOKEN && has_arg_pair -e EAS_PROJECT_ID; then ok "secrets passed by name"; else fail "env by name: $argv"; fi
if ! grep -q "$TOKEN" "$ARGV" && [[ "$ERR" != *"$TOKEN"* ]]; then ok "token value not in argv or output"; else fail "token leaked"; fi
if grep -q '^token=env$' "$SEEN"; then ok "token reaches docker via env"; else fail "token env: $(cat "$SEEN")"; fi
if has_arg_pair --memory 8g && has_arg_pair --cpus 6 && has_arg_pair run --rm; then ok "limits and --rm"; else fail "limits: $argv"; fi
if grep -qx -- "$ROOT/android/keystore:/keystore:ro" "$ARGV" && grep -qx -- "$REPO:/work" "$ARGV" &&
  grep -qx -- "$ROOT/android/cache:/cache" "$ARGV"; then ok "mounts (keystore read-only)"; else fail "mounts: $argv"; fi
if [ -d "$ROOT/android/cache/npm" ] && [ -d "$ROOT/android/cache/gradle" ]; then ok "cache dirs created"; else fail "cache dirs"; fi
if grep -qx 'npm_config_cache=/cache/npm' "$ARGV" && grep -qx 'GRADLE_USER_HOME=/cache/gradle' "$ARGV" &&
  grep -qx 'EAS_LOCAL_BUILD_WORKINGDIR=/tmp/[^ ]*' "$ARGV" && has_arg_pair -e APP_VERSION && has_arg_pair -e ANDROID_VERSION_CODE &&
  has_arg_pair -w /work; then ok "build env and workdir"; else fail "build env: $argv"; fi
if grep -q 'npm ci' "$ARGV" && grep -q 'eas build --local --non-interactive --platform android' "$ARGV" &&
  grep -qx 'staging' "$ARGV" && grep -qx "/work/$OUT" "$ARGV"; then ok "inner command, profile and output"; else fail "inner: $argv"; fi
if ! grep -qE '^(EXPO_TOKEN|EAS_PROJECT_ID|APP_VERSION|ANDROID_VERSION_CODE)=' "$ARGV"; then ok "no NAME=value for passed-through env"; else fail "NAME=value: $argv"; fi
if grep -q '^creds=present$' "$SEEN" && [ ! -e "$CREDS" ]; then ok "credentials.json present during run, gone after success"; else fail "creds: seen='$(cat "$SEEN")' exists=$([ -e "$CREDS" ] && echo y)"; fi
case "$(uname -s)" in
  MINGW* | MSYS*) ;;
  *) if grep -q '^mode=600$' "$SEEN"; then ok "credentials.json mode 600"; else fail "mode: $(cat "$SEEN")"; fi ;;
esac

# 2. Container failure: non-zero, credentials gone.
reset
build STUB_FAIL=1 -- beta 1.2.3-4-gabc123 7 "$OUT"
if [ "$RC" -ne 0 ] && grep -q '^creds=present$' "$SEEN" && [ ! -e "$CREDS" ]; then ok "container failure: non-zero, credentials removed"; else fail "container failure rc=$RC exists=$([ -e "$CREDS" ] && echo y)"; fi

# 3. Container succeeds but no APK: non-zero, credentials gone; a stale APK from before does not count.
reset
mkdir -p "$REPO/dist"
printf 'old' >"$REPO/$OUT"
build STUB_NOAPK=1 -- staging 0.1.0 3 "$OUT"
if [ "$RC" -ne 0 ] && [ ! -e "$CREDS" ] && [[ "$ERR" =~ APK ]]; then ok "missing APK: non-zero"; else fail "missing APK rc=$RC err='$ERR'"; fi

# 4. Refused before docker runs: exit 2, no docker call, no credentials.json.
refused() { # <label> [VAR=value ...] -- <args...>
  local label="$1"
  shift
  reset
  build "$@"
  if [ "$RC" -eq 2 ] && [ ! -e "$ARGV" ] && [ ! -e "$CREDS" ]; then ok "refused: $label"; else fail "refused $label: rc=$RC err='$ERR'"; fi
}
refused "missing EXPO_TOKEN" EXPO_TOKEN= -- staging 0.1.0 3 "$OUT"
refused "missing EAS_PROJECT_ID" EAS_PROJECT_ID= -- staging 0.1.0 3 "$OUT"
refused "bad profile" -- prod 0.1.0 3 "$OUT"
refused "empty version" -- staging "" 3 "$OUT"
refused "bad version" -- staging 0.1 3 "$OUT"
refused "version code 0" -- staging 0.1.0 0 "$OUT"
refused "version code too big" -- staging 0.1.0 2100000001 "$OUT"
refused "version code not a number" -- staging 0.1.0 1x "$OUT"
refused "absolute output" -- staging 0.1.0 3 /tmp/x.apk
refused "output escapes repo" -- staging 0.1.0 3 ../x.apk
refused "no output" -- staging 0.1.0 3
reset
rm "$ROOT/android/keystore/keystore.jks"
build -- staging 0.1.0 3 "$OUT"
if [ "$RC" -eq 2 ] && [ ! -e "$ARGV" ]; then ok "refused: missing keystore"; else fail "missing keystore rc=$RC"; fi
reset
rm "$ROOT/android/keystore/credentials.json"
build -- staging 0.1.0 3 "$OUT"
if [ "$RC" -eq 2 ] && [ ! -e "$ARGV" ] && [ ! -e "$CREDS" ]; then ok "refused: missing credentials.json"; else fail "missing credentials.json rc=$RC"; fi
reset
rm "$REPO/apps/mobile/package.json"
build -- staging 0.1.0 3 "$OUT"
if [ "$RC" -eq 2 ] && [ ! -e "$ARGV" ]; then ok "refused: not the repo root"; else fail "not repo root rc=$RC"; fi

if [ "$FAILS" -eq 0 ]; then
  echo "all build tests passed"
else
  echo "$FAILS failure(s)"
  exit 1
fi
