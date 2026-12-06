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

RMLOG="$T/rm"
VARGV="$T/vargv"
INNER="$T/inner"

# The stub logs `docker rm` calls to STUB_RM. The version check (`docker run ... --network none`) logs
# its argv to STUB_VARGV and prints aapt2 badging with the version from APP_VERSION/ANDROID_VERSION_CODE
# (or STUB_BADGE_NAME/STUB_BADGE_CODE), or fails (STUB_VFAIL). Any other `docker run` logs its argv (one
# per line), records what it saw of the checkout and env, then writes the APK unless told to fail
# (STUB_FAIL), skip it (STUB_NOAPK) or hang (STUB_SLEEP). STUB_EXEC runs the in-container command (the args
# after the image) here, with fake npm and eas first on PATH and ANDROID_HOME at a fake SDK.
STUB="$T/docker"
cat >"$STUB" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = rm ]; then
  printf '%s\n' "$*" >>"$STUB_RM"
  exit 0
fi
if printf '%s\n' "$@" | grep -qx -- --network; then
  printf '%s\n' "$@" >"$STUB_VARGV"
  [ -n "${STUB_VFAIL:-}" ] && exit 1
  if [ -n "${STUB_EXEC:-}" ]; then
    while [ "$1" != izi-crawler-builder:local ]; do shift; done
    shift
    ANDROID_HOME="$STUB_FAKESDK" "$@"
    exit $?
  fi
  echo "package: name='si.example.app' versionCode='${STUB_BADGE_CODE-$ANDROID_VERSION_CODE}' versionName='${STUB_BADGE_NAME-$APP_VERSION}' platformBuildVersionName='16'"
  echo "sdkVersion:'24'"
  exit 0
fi
printf '%s\n' "$@" >"$STUB_ARGV"
{
  [ -f apps/mobile/credentials.json ] && echo "creds=present"
  [ "${EXPO_TOKEN:-}" = "$STUB_TOKEN" ] && echo "token=env"
  case "$(uname -s)" in MINGW* | MSYS*) ;; *) echo "mode=$(stat -c %a apps/mobile/credentials.json)" ;; esac
} >"$STUB_SEEN"
[ -n "${STUB_FAIL:-}" ] && exit 1
if [ -n "${STUB_SLEEP:-}" ]; then
  echo "$PPID" >"$STUB_SEEN.ppid"
  sleep 60 &
  trap 'kill $!; exit 143' TERM
  wait
  exit 0
fi
if [ -n "${STUB_EXEC:-}" ]; then
  while [ "$1" != izi-crawler-builder:local ]; do shift; done
  shift
  PATH="$STUB_FAKEBIN:$PATH" "$@" || exit $?
fi
[ -n "${STUB_NOAPK:-}" ] && exit 0
mkdir -p "$(dirname "$STUB_OUT")"
printf 'apk' >"$STUB_OUT"
EOF
chmod +x "$STUB"

# Fake npm and eas for STUB_EXEC: log cwd, args (one per line) and whether EXPO_TOKEN is set.
FAKEBIN="$T/bin"
mkdir -p "$FAKEBIN"
for tool in npm eas; do
  cat >"$FAKEBIN/$tool" <<EOF
#!/usr/bin/env bash
{
  echo "== $tool"
  echo "cwd=\$(pwd)"
  echo "token=\${EXPO_TOKEN:+set}"
  printf 'arg=%s\n' "\$@"
} >>"$INNER"
EOF
  chmod +x "$FAKEBIN/$tool"
done

# Fake SDK for STUB_EXEC's version check: aapt2 logs its args and prints badging like the stub does.
FAKESDK="$T/sdk"
mkdir -p "$FAKESDK/build-tools/37.0.0"
cat >"$FAKESDK/build-tools/37.0.0/aapt2" <<EOF
#!/usr/bin/env bash
{
  echo "== aapt2"
  printf 'arg=%s\n' "\$@"
} >>"$INNER"
echo "package: name='si.example.app' versionCode='\$ANDROID_VERSION_CODE' versionName='\$APP_VERSION'"
EOF
chmod +x "$FAKESDK/build-tools/37.0.0/aapt2"

reset() {
  rm -rf "$ROOT" "$REPO" "$ARGV" "$VARGV" "$SEEN" "$RMLOG" "$INNER"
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
    STUB_ARGV="$ARGV" STUB_SEEN="$SEEN" STUB_TOKEN="$TOKEN" STUB_OUT="$REPO/$OUT" STUB_RM="$RMLOG" STUB_FAKEBIN="$FAKEBIN" \
    STUB_VARGV="$VARGV" STUB_FAKESDK="$FAKESDK" ${envs[@]+"${envs[@]}"} bash "$SCRIPT" "$@") >"$T/out" 2>"$T/err"
  RC=$?
  ERR="$(cat "$T/out" "$T/err")"
}

has_arg_pair() { # <a> <b> [file]: the argv log (default the build's) has <a> immediately followed by <b>
  awk -v a="$1" -v b="$2" 'prev == a && $0 == b { f = 1 } { prev = $0 } END { exit !f }' "${3:-$ARGV}"
}

# 1. Success: docker argv, secrets by name only, credentials present during and gone after.
reset
build -- staging 0.1.0 3 "$OUT"
argv="$(cat "$ARGV" 2>/dev/null)"
if [ "$RC" -eq 0 ] && [ -s "$REPO/$OUT" ]; then ok "success exits 0 with the APK"; else fail "success rc=$RC err='$ERR'"; fi
if has_arg_pair -e EXPO_TOKEN && has_arg_pair -e EAS_PROJECT_ID; then ok "secrets passed by name"; else fail "env by name: $argv"; fi
if ! grep -q "$TOKEN" "$ARGV" && [[ "$ERR" != *"$TOKEN"* ]]; then ok "token value not in argv or output"; else fail "token leaked"; fi
if grep -q '^token=env$' "$SEEN"; then ok "token reaches docker via env"; else fail "token env: $(cat "$SEEN")"; fi
if has_arg_pair --memory 8g && has_arg_pair --cpus 6 && has_arg_pair run --rm && grep -qx -- --init "$ARGV"; then ok "limits, --rm, --init"; else fail "limits: $argv"; fi
if awk 'prev == "--name" && $0 ~ /^izi-android-build-[0-9]+-[0-9]+$/ { f = 1 } { prev = $0 } END { exit !f }' "$ARGV"; then ok "named container"; else fail "name: $argv"; fi
if has_arg_pair --label izi-android-build; then ok "labelled for the workflow cleanup"; else fail "label: $argv"; fi
# The version check: a second container with the label, no network, no secrets, no keystore, checkout read-only.
vargv="$(cat "$VARGV" 2>/dev/null)"
if [ -n "$vargv" ] && has_arg_pair run --rm "$VARGV" && has_arg_pair --label izi-android-build "$VARGV" &&
  has_arg_pair --network none "$VARGV" && has_arg_pair -v "$REPO:/work:ro" "$VARGV" &&
  has_arg_pair verify "/work/$OUT" "$VARGV" && grep -q 'dump badging' "$VARGV" &&
  ! grep -qx -- -e "$VARGV" && ! grep -q keystore "$VARGV" && ! grep -q "$TOKEN" "$VARGV"; then
  ok "version check container: label, no network, no secrets, read-only"
else fail "version check argv: $vargv"; fi
if [[ "$ERR" == *"built $OUT (0.1.0, 3)"* ]]; then ok "version checked"; else fail "version log: $ERR"; fi
if has_arg_pair -v "$ROOT/android/keystore:/keystore:ro" && has_arg_pair -v "$REPO:/work" &&
  has_arg_pair -v "$ROOT/android/cache:/cache"; then ok "mounts after -v (keystore read-only)"; else fail "mounts: $argv"; fi
if [ -d "$ROOT/android/cache/npm" ] && [ -d "$ROOT/android/cache/gradle" ]; then ok "cache dirs created"; else fail "cache dirs"; fi
if grep -qx 'npm_config_cache=/cache/npm' "$ARGV" && grep -qx 'GRADLE_USER_HOME=/cache/gradle' "$ARGV" &&
  grep -qx 'EAS_LOCAL_BUILD_WORKINGDIR=/tmp/[^ ]*' "$ARGV" && has_arg_pair -e APP_VERSION && has_arg_pair -e ANDROID_VERSION_CODE &&
  has_arg_pair -w /work; then ok "build env and workdir"; else fail "build env: $argv"; fi
if grep -q 'npm ci' "$ARGV" && grep -q 'eas build --local --non-interactive --platform android' "$ARGV" &&
  has_arg_pair build staging && has_arg_pair staging "/work/$OUT"; then ok "inner command, profile and output"; else fail "inner: $argv"; fi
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

# 3b. The APK's version does not match: non-zero, both versions logged, APK removed so it cannot be
# published. A failing version check also fails the build.
for case in "STUB_BADGE_CODE=4" "STUB_BADGE_NAME=0.0.0"; do
  reset
  build "$case" -- staging 0.1.0 3 "$OUT"
  if [ "$RC" -eq 1 ] && [[ "$ERR" == *"expected '3' and '0.1.0'"* ]] && [[ "$ERR" == *"has versionCode '${case#STUB_BADGE_CODE=}"* || "$ERR" == *"versionName '0.0.0'"* ]] &&
    [ ! -e "$REPO/$OUT" ] && [ ! -e "$CREDS" ]; then ok "version mismatch ($case): exit 1, APK removed"; else fail "mismatch $case: rc=$RC err='$ERR'"; fi
done
reset
build STUB_VFAIL=1 -- staging 0.1.0 3 "$OUT"
if [ "$RC" -eq 1 ] && [[ "$ERR" =~ "could not read the APK version" ]] && [ ! -e "$REPO/$OUT" ]; then ok "version check failure: exit 1, APK removed"; else fail "vfail: rc=$RC err='$ERR'"; fi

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
refused "output starting with -" -- staging 0.1.0 3 -x.apk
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

# 5. A credentials.json already in the checkout (or a symlink there) is refused and left untouched.
reset
echo keep >"$CREDS"
build -- staging 0.1.0 3 "$OUT"
if [ "$RC" -eq 2 ] && [ ! -e "$ARGV" ] && [ "$(cat "$CREDS")" = keep ]; then ok "refused: existing credentials.json, untouched"; else fail "existing creds rc=$RC"; fi
rm -f "$CREDS"
case "$(uname -s)" in
  MINGW* | MSYS*) ;; # Git Bash ln -s copies instead of linking
  *)
    reset
    ln -s "$T/nowhere" "$CREDS"
    build -- staging 0.1.0 3 "$OUT"
    if [ "$RC" -eq 2 ] && [ ! -e "$ARGV" ] && [ -L "$CREDS" ]; then ok "refused: dangling symlink, untouched"; else fail "symlink rc=$RC"; fi
    rm -f "$CREDS"
    ;;
esac

# 6. The in-container command, run by the stub with fake npm and eas: npm ci at the repo root without
# EXPO_TOKEN, then eas in apps/mobile with the profile and an output path holding a space as one argument.
reset
SPACED="dist/my app.apk"
build STUB_EXEC=1 STUB_OUT="$REPO/$SPACED" -- staging 0.1.0 3 "$SPACED"
inner="$(cat "$INNER" 2>/dev/null)"
npm_part="$(sed -n '/^== npm$/,/^== eas$/p' "$INNER" 2>/dev/null)"
eas_part="$(sed -n '/^== eas$/,/^== aapt2$/p' "$INNER" 2>/dev/null)"
if [ "$RC" -eq 0 ] && grep -qx "cwd=$REPO" <<<"$npm_part" && grep -qx 'token=' <<<"$npm_part" &&
  [ "$(grep '^arg=' <<<"$npm_part")" = "arg=ci" ]; then
  ok "npm ci at the repo root without EXPO_TOKEN"
else fail "npm: rc=$RC err='$ERR' inner='$inner'"; fi
want_eas="$(printf 'arg=%s\n' build --local --non-interactive --platform android --profile staging --output "/work/$SPACED")"
if grep -qx "cwd=$REPO/apps/mobile" <<<"$eas_part" && grep -qx 'token=set' <<<"$eas_part" &&
  [ "$(grep '^arg=' <<<"$eas_part")" = "$want_eas" ]; then
  ok "eas in apps/mobile with profile and spaced output"
else fail "eas: inner='$inner'"; fi
aapt_part="$(sed -n '/^== aapt2$/,$p' "$INNER" 2>/dev/null)"
if [ "$(grep '^arg=' <<<"$aapt_part")" = "$(printf 'arg=%s\n' dump badging "/work/$SPACED")" ]; then
  ok "aapt2 from ANDROID_HOME/build-tools dumps the spaced output"
else fail "aapt2: inner='$inner' err='$ERR'"; fi

# 7. TERM while the container runs: build.sh exits promptly, removes its named container and credentials.json.
reset
# The wrapper writes build.sh's exit code and exit time to a file: polling with kill -0 would also see an
# unreaped zombie, and Git Bash's kill can itself block for seconds, so the time is taken where build.sh ends.
# The stub records build.sh's PID (its parent), so TERM goes to build.sh itself. The stub would sleep 60s;
# the bound is 15s because Git Bash's kill can block for about 5s.
TERM_RC="$T/term-rc"
rm -f "$TERM_RC" "$SEEN.ppid"
(
  cd "$REPO" || exit
  env IZI_ROOT="$ROOT" IZI_DOCKER="$STUB" EXPO_TOKEN="$TOKEN" EAS_PROJECT_ID="proj-id" \
    STUB_ARGV="$ARGV" STUB_SEEN="$SEEN" STUB_TOKEN="$TOKEN" STUB_OUT="$REPO/$OUT" STUB_RM="$RMLOG" STUB_SLEEP=1 \
    bash "$SCRIPT" staging 0.1.0 3 "$OUT" >/dev/null 2>&1
  echo "$? $(date +%s)" >"$TERM_RC"
) &
wrapper=$!
for _ in $(seq 1 100); do
  [ -s "$SEEN.ppid" ] && break
  sleep 0.1
done
start="$(date +%s)"
kill -TERM "$(cat "$SEEN.ppid")"
for _ in $(seq 1 200); do
  [ -s "$TERM_RC" ] && break
  sleep 0.1
done
RC='' ended=''
read -r RC ended 2>/dev/null <"$TERM_RC"
if [ -z "${RC:-}" ]; then
  fail "TERM: build.sh still running after 20s"
  kill -KILL "$(cat "$SEEN.ppid")" 2>/dev/null
fi
wait "$wrapper"
elapsed=$((${ended:-$start} - start))
[ -n "${ended:-}" ] || elapsed=99
name="$(awk 'prev == "--name" { print; exit } { prev = $0 }' "$ARGV" 2>/dev/null)"
if [ "${RC:-0}" -ne 0 ] && [ "$elapsed" -le 15 ] && [ -n "$name" ] && grep -qxF "rm -f $name $name-verify" "$RMLOG" 2>/dev/null &&
  [ ! -e "$CREDS" ]; then
  ok "TERM: exits $RC, removes containers $name(-verify) and credentials.json"
else fail "TERM: rc=$RC elapsed=${elapsed}s name='$name' rm='$(cat "$RMLOG" 2>/dev/null)' creds=$([ -e "$CREDS" ] && echo y)"; fi

if [ "$FAILS" -eq 0 ]; then
  echo "all build tests passed"
else
  echo "$FAILS failure(s)"
  exit 1
fi
