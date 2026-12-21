#!/usr/bin/env bash
# Tests deploy/screenshots/run-in-container.sh with a stub docker (IZI_DOCKER). Works in Git Bash and on Linux.
# shellcheck disable=SC2015 # `cond && ok || fail`: ok never fails
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../run-in-container.sh"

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

# The stub logs its arguments (one per line) to STUB_ARGV, `docker stop` and `docker rm` calls to STUB_RM, and exits with
# STUB_EXIT (default 0). STUB_SLEEP makes `docker run` hang until killed. STUB_LATE makes `docker run` print a
# line every 0.1 s and go on for 10 s after a SIGTERM, as a client still passing on a container's output.
STUB="$T/docker"
cat >"$STUB" <<'STUB_EOF'
#!/usr/bin/env bash
if [ "$1" = rm ] || [ "$1" = stop ]; then
  printf '%s\n' "$*" >>"$STUB_RM"
  exit 0
fi
printf '%s\n' "$@" >"$STUB_ARGV"
if [ -n "${STUB_LATE:-}" ]; then
  late=0
  trap 'late=1' TERM
  for _ in $(seq 1 1000); do
    echo "line from the container"
    sleep 0.1
    if [ "$late" -gt 0 ]; then
      late=$((late + 1))
      [ "$late" -lt 100 ] || exit 0
    fi
  done
  exit 0
fi
[ -n "${STUB_SLEEP:-}" ] && sleep "$STUB_SLEEP"
exit "${STUB_EXIT:-0}"
STUB_EOF
chmod +x "$STUB"

export IZI_DOCKER="$STUB" IZI_ROOT="$T/root"
export STUB_ARGV="$T/argv" STUB_RM="$T/rm"
BRANCH="$T/branch"
WORK="$T/work"
mkdir -p "$BRANCH" "$WORK"

run() {
  rm -f "$STUB_ARGV" "$STUB_RM"
  "$SCRIPT" "$@" >"$T/out" 2>&1
}
has() { grep -qxF -- "$1" "$STUB_ARGV"; }
has_pair() { grep -xF -A1 -- "$1" "$STUB_ARGV" | grep -qxF -- "$2"; }
# Refused: exit 2, docker never called.
bad() {
  local why="$1"
  shift
  run "$@"
  local rc=$?
  if [ "$rc" -eq 2 ] && [ ! -e "$STUB_ARGV" ]; then ok "$why"; else fail "$why (exit $rc, docker called: $([ -e "$STUB_ARGV" ] && echo yes || echo no))"; fi
}

# net mode
run net izi-shot-1 "$BRANCH" "$WORK" -- echo hi
rc=$?
[ "$rc" -eq 0 ] || fail "net: exit $rc, wanted 0"
has_pair --network izi-screenshots && ok "net uses the izi-screenshots network" || fail "net: no --network izi-screenshots"
has "$BRANCH:/branch:ro" && ok "net mounts the branch read-only" || fail "net: no $BRANCH:/branch:ro"
has "$WORK:/work" && ok "net mounts the work dir" || fail "net: no work mount"
has "$IZI_ROOT/screenshots/cache/npm:/cache/npm" && ok "net mounts the npm cache" || fail "net: no npm cache mount"
has "npm_config_cache=/cache/npm" && ok "net sets npm_config_cache" || fail "net: no npm_config_cache"
[ -d "$IZI_ROOT/screenshots/cache/npm" ] && ok "net creates the cache folder" || fail "net: cache folder not created"
has_pair --pull never && has --rm && has --init && has_pair --name izi-shot-1 && has_pair --label izi-screenshots \
  && has_pair --memory 8g && has_pair --cpus 6 && has_pair --cap-drop ALL \
  && has_pair --security-opt no-new-privileges && has_pair -w /work && has_pair --pids-limit 4096 \
  && ok "net passes the fixed flags" || fail "net: a fixed flag is missing"
has izi-crawler-screenshots:local && ok "default image" || fail "default image missing"
tail -n 2 "$STUB_ARGV" | tr '\n' ' ' | grep -qF 'echo hi' && ok "the command comes last" || fail "command not last"

# net mode gives the owner rwx back on the npm cache before it is used again (a hostile install could leave
# 000 folders there). A chmod on PATH logs the call and runs the real one.
mkdir -p "$T/bin"
cat >"$T/bin/chmod" <<'CHMOD_EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$CHMOD_LOG"
exec "$REAL_CHMOD" "$@"
CHMOD_EOF
"$(command -v chmod)" +x "$T/bin/chmod"
REAL_CHMOD="$(command -v chmod)"
export CHMOD_LOG="$T/chmod.log" REAL_CHMOD
mkdir -p "$IZI_ROOT/screenshots/cache/npm/locked"
chmod 000 "$IZI_ROOT/screenshots/cache/npm/locked"
rm -f "$CHMOD_LOG"
PATH="$T/bin:$PATH" run net izi-shot-1 "$BRANCH" "$WORK" -- echo hi
grep -qxF -- "-R u+rwX -- $IZI_ROOT/screenshots/cache/npm" "$CHMOD_LOG" 2>/dev/null \
  && ok "net gives the owner rwx back on the npm cache" || fail "net: no chmod -R u+rwX on the npm cache"
[ -r "$IZI_ROOT/screenshots/cache/npm/locked" ] && [ -x "$IZI_ROOT/screenshots/cache/npm/locked" ] \
  && ok "a 000 folder in the cache is usable again" || fail "a 000 folder in the cache is still locked"
rm -f "$CHMOD_LOG"
rm -rf "$IZI_ROOT/screenshots/cache"
PATH="$T/bin:$PATH" run net izi-shot-1 "$BRANCH" "$WORK" -- echo hi
rc=$?
[ "$rc" -eq 0 ] && [ ! -s "$CHMOD_LOG" ] && [ -d "$IZI_ROOT/screenshots/cache/npm" ] \
  && ok "no cache yet: no chmod, the folder is created" || fail "no cache yet: exit $rc or chmod called"
PATH="$T/bin:$PATH" REAL_CHMOD=false run net izi-shot-1 "$BRANCH" "$WORK" -- echo hi
rc=$?
[ "$rc" -eq 0 ] && ok "a failing chmod is ignored" || fail "a failing chmod stopped the run (exit $rc)"

# nonet mode
rm -f "$CHMOD_LOG"
PATH="$T/bin:$PATH" run nonet izi-shot-2 "$BRANCH" "$WORK" -- echo hi
rc=$?
[ "$rc" -eq 0 ] || fail "nonet: exit $rc, wanted 0"
[ ! -s "$CHMOD_LOG" ] && ok "nonet does not touch the cache" || fail "nonet: chmod called"
has_pair --network none && ok "nonet uses --network none" || fail "nonet: no --network none"
! grep -qF "/cache/npm" "$STUB_ARGV" && ok "nonet has no cache mount" || fail "nonet: cache mounted"
! grep -qF "npm_config_cache" "$STUB_ARGV" && ok "nonet has no npm_config_cache" || fail "nonet: npm_config_cache set"

# the branch is always read-only, whatever the caller's environment says
has "$BRANCH:/branch:ro" && ok "nonet mounts the branch read-only" || fail "nonet: no $BRANCH:/branch:ro"
IZI_BRANCH_READONLY=0 run nonet izi-shot-2 "$BRANCH" "$WORK" -- echo hi
has "$BRANCH:/branch:ro" && ! has "$BRANCH:/branch" && ok "no way to mount the branch writable" || fail "the branch mount is not :ro"

# no work dir
run nonet izi-shot-2 "$BRANCH" - -- echo hi
rc=$?
[ "$rc" -eq 0 ] || fail "no work dir: exit $rc, wanted 0"
! grep -qF ":/work" "$STUB_ARGV" && ok "'-' gives no /work mount" || fail "'-' still mounts /work"
has_pair -w /work && ok "'-' still works in /work (the container's own)" || fail "'-' lost -w /work"

# no branch dir
run net izi-shot-3 - "$WORK" -- echo hi
rc=$?
[ "$rc" -eq 0 ] || fail "no branch: exit $rc, wanted 0"
! grep -qF ":/branch" "$STUB_ARGV" && ok "'-' gives no /branch mount" || fail "'-' still mounts /branch"
has "$WORK:/work" && ok "'-' keeps the work mount" || fail "'-' lost the work mount"

# image override
IZI_SCREENSHOTS_IMAGE=other:tag run nonet izi-shot-4 - "$WORK" -- true
has other:tag && ok "image override" || fail "image override ignored"

# The emulator and fetch modes. A file stands in for /dev/kvm; a stub nproc prints STUB_NPROC.
EXPO_GO="$IZI_ROOT/screenshots/cache/expo-go"
FETCH=(node /tools/fetch-expo-go.mjs)
: >"$T/kvm"
export IZI_KVM_DEVICE="$T/kvm"
KVM_GID="$(stat -c %g "$T/kvm")"
mkdir -p "$T/emubin"
cat >"$T/emubin/nproc" <<'NPROC_EOF'
#!/usr/bin/env bash
echo "${STUB_NPROC:-14}"
NPROC_EOF
chmod +x "$T/emubin/nproc"
export PATH="$T/emubin:$PATH"

# emulator mode
rm -rf "$IZI_ROOT/screenshots/cache"
run emulator izi-emu-1 "$BRANCH" "$WORK" -- emulator -accel-check
rc=$?
[ "$rc" -eq 0 ] || fail "emulator: exit $rc, wanted 0 ($(cat "$T/out"))"
has izi-crawler-screenshots-android:local && has_pair --network none && ! has izi-crawler-screenshots:local \
  && ok "emulator uses the Android image and no network" || fail "emulator: wrong image or network"
IZI_SCREENSHOTS_IMAGE=other:tag run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
has izi-crawler-screenshots-android:local && ! has other:tag \
  && ok "emulator ignores IZI_SCREENSHOTS_IMAGE" || fail "emulator: image override was used"
run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
has_pair --device "$T/kvm" && has_pair --group-add "$KVM_GID" \
  && ok "emulator passes KVM and its group" || fail "emulator: no --device $T/kvm or --group-add $KVM_GID"
has_pair --memory 20g && has_pair --pids-limit 8192 && has_pair --shm-size 2g && has_pair --cpus 12 \
  && ! has 8g && ! has 4096 \
  && ok "emulator has the larger limits" || fail "emulator: wrong limits"
STUB_NPROC=4 run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
has_pair --cpus 4 && ok "emulator takes fewer CPUs on a smaller host" || fail "emulator: wanted --cpus 4 with 4 CPUs"
run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
has_pair --pull never && has --rm && has --init && has_pair --name izi-emu-1 && has_pair --label izi-screenshots \
  && has_pair --cap-drop ALL && has_pair --security-opt no-new-privileges && has_pair -w /work \
  && has "$BRANCH:/branch:ro" && has "$WORK:/work" \
  && ok "emulator keeps the fixed flags" || fail "emulator: a fixed flag is missing"
has "$EXPO_GO:/cache/expo-go:ro" && [ -d "$EXPO_GO" ] \
  && ok "emulator mounts the Expo Go cache read-only" || fail "emulator: no $EXPO_GO:/cache/expo-go:ro or no folder"
mounts="$(grep -xF -A1 -- -v "$STUB_ARGV" | grep -v -e '^-v$' -e '^--$')"
[ "$mounts" = "$(printf '%s\n' "$BRANCH:/branch:ro" "$WORK:/work" "$EXPO_GO:/cache/expo-go:ro")" ] \
  && ! has -e && ok "emulator mounts nothing else" || fail "emulator: mounts or -e beyond branch, work, cache: $mounts"
[ ! -e "$IZI_ROOT/screenshots/cache/npm" ] && ok "emulator does not touch the npm cache" || fail "emulator: npm cache created"
IZI_KVM_DEVICE="$T/nope" run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
rc=$?
[ "$rc" -eq 2 ] && grep -qF "/dev/kvm is missing" "$T/out" && [ ! -e "$STUB_ARGV" ] \
  && ok "emulator without KVM" || fail "emulator without KVM: exit $rc, docker called: $([ -e "$STUB_ARGV" ] && echo yes || echo no)"
cat >"$T/emubin/stat" <<'STAT_EOF'
#!/usr/bin/env bash
echo "?"
STAT_EOF
chmod +x "$T/emubin/stat"
run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
rc=$?
rm -f "$T/emubin/stat"
[ "$rc" -eq 2 ] && grep -qF "cannot read the group of /dev/kvm" "$T/out" && [ ! -e "$STUB_ARGV" ] \
  && ok "emulator refuses a group id that is not a number" || fail "emulator with a bad group id: exit $rc"
# Group 0 is root's: --group-add 0 would give branch code root's group.
cat >"$T/emubin/stat" <<'STAT_EOF'
#!/usr/bin/env bash
echo 0
STAT_EOF
chmod +x "$T/emubin/stat"
run emulator izi-emu-1 "$BRANCH" "$WORK" -- true
rc=$?
rm -f "$T/emubin/stat"
[ "$rc" -eq 2 ] && grep -qF "/dev/kvm belongs to group 0" "$T/out" && [ ! -e "$STUB_ARGV" ] \
  && ok "emulator refuses KVM in group 0" || fail "emulator with KVM in group 0: exit $rc ($(cat "$T/out"))"
STUB_NPROC=abc bad "emulator refuses a CPU count that is not a number" emulator izi-emu-1 "$BRANCH" "$WORK" -- true
: >"$T/kvm,x"
IZI_KVM_DEVICE="$T/kvm,x" bad "emulator refuses a KVM path with ','" emulator izi-emu-1 "$BRANCH" "$WORK" -- true

# fetch mode
rm -rf "$IZI_ROOT/screenshots/cache"
run fetch izi-fetch-1 "$BRANCH" "$WORK" -- "${FETCH[@]}" --x y
rc=$?
[ "$rc" -eq 0 ] || fail "fetch: exit $rc, wanted 0 ($(cat "$T/out"))"
has "$EXPO_GO:/cache/expo-go" && ! has "$EXPO_GO:/cache/expo-go:ro" && [ -d "$EXPO_GO" ] \
  && has_pair --network izi-screenshots && ! grep -qF /cache/npm "$STUB_ARGV" && ! has -e \
  && has_pair --memory 8g && has_pair --cpus 6 && has_pair --pids-limit 4096 \
  && ok "fetch mounts the Expo Go cache writable, on the fenced network" || fail "fetch: wrong mounts, network or limits"
has izi-crawler-screenshots:local && ! grep -qF -- --device "$STUB_ARGV" && ! grep -qF -- --group-add "$STUB_ARGV" \
  && ok "fetch uses the screenshots image, no KVM" || fail "fetch: wrong image or KVM passed"
tail -n 4 "$STUB_ARGV" | tr '\n' ' ' | grep -qxF 'node /tools/fetch-expo-go.mjs --x y ' \
  && ok "fetch passes the fetcher's arguments" || fail "fetch: command not passed as given"
has_pair --pull never && has --rm && has --init && has_pair --name izi-fetch-1 && has_pair --label izi-screenshots \
  && has_pair --cap-drop ALL && has_pair --security-opt no-new-privileges && has_pair -w /work \
  && has "$BRANCH:/branch:ro" && ! has "$BRANCH:/branch" && has "$WORK:/work" \
  && ok "fetch keeps the fixed flags" || fail "fetch: a fixed flag is missing"
bad "fetch runs only the fetcher: bash" fetch izi-fetch-1 "$BRANCH" "$WORK" -- bash -c true
bad "fetch runs only the fetcher: another script" fetch izi-fetch-1 "$BRANCH" "$WORK" -- node /work/src/x.mjs
bad "fetch runs only the fetcher: node alone" fetch izi-fetch-1 "$BRANCH" "$WORK" -- node
run fetch izi-fetch-1 "$BRANCH" "$WORK" -- bash -c true
grep -qF "fetch mode runs only node /tools/fetch-expo-go.mjs" "$T/out" \
  && ok "fetch says what it runs" || fail "fetch: wrong message: $(cat "$T/out")"

# net and nonet never get the Expo Go cache or KVM
for mode in net nonet; do
  run "$mode" izi-shot-9 "$BRANCH" "$WORK" -- true
  ! grep -qF -e expo-go -e --device -e --group-add "$STUB_ARGV" \
    && ok "$mode: no Expo Go cache, no KVM" || fail "$mode: has the Expo Go cache or KVM"
done

# a linked Expo Go cache is refused (needs real symlinks: Linux)
rm -rf "$IZI_ROOT/screenshots/cache"
mkdir -p "$IZI_ROOT/screenshots/cache" "$T/elsewhere"
ln -s "$T/elsewhere" "$EXPO_GO" 2>/dev/null
if [ -L "$EXPO_GO" ]; then
  bad "fetch refuses a linked Expo Go cache" fetch izi-fetch-1 "$BRANCH" "$WORK" -- "${FETCH[@]}"
  grep -qF "$EXPO_GO is a link; remove it" "$T/out" && ok "the link refusal names the path" || fail "link refusal: $(cat "$T/out")"
  bad "emulator refuses a linked Expo Go cache" emulator izi-emu-1 "$BRANCH" "$WORK" -- true
else
  ok "skipped: a linked Expo Go cache (no symlinks on this system)"
fi
rm -rf "$IZI_ROOT/screenshots/cache"

# nothing dangerous, any mode
for mode in net nonet fetch emulator; do
  if [ "$mode" = fetch ]; then cmd=("${FETCH[@]}"); else cmd=(true); fi
  run "$mode" izi-shot-5 "$BRANCH" "$WORK" -- "${cmd[@]}"
  [ -e "$STUB_ARGV" ] || fail "$mode: docker not called"
  for bad in docker.sock /srv/izi-crawler/android --env EXPO_TOKEN --privileged; do
    if grep -qF -- "$bad" "$STUB_ARGV"; then fail "$mode: arguments contain $bad"; else ok "$mode: no $bad"; fi
  done
  # the only -e is the npm cache setting, and only in net mode
  others="$(grep -xF -A1 -- -e "$STUB_ARGV" | grep -v -e '^-e$' -e '^--$' -e '^npm_config_cache=/cache/npm$' || true)"
  [ -z "$others" ] && ok "$mode: no other -e" || fail "$mode: unexpected -e $others"
  if [ "$mode" != net ] && has -e; then fail "$mode: has -e"; fi
done

# exit code passes through
STUB_EXIT=7 run net izi-shot-6 "$BRANCH" "$WORK" -- false
rc=$?
[ "$rc" -eq 7 ] && ok "exit code 7 passes through" || fail "exit $rc, wanted 7"

# bad arguments: exit 2, docker never called
bad "relative work dir" net izi-shot-7 "$BRANCH" work -- true
bad "missing work dir" net izi-shot-7 "$BRANCH" "$T/nope" -- true
bad "mode other than net/nonet/fetch/emulator" host izi-shot-7 "$BRANCH" "$WORK" -- true
bad "name with capitals" net Izi-Shot "$BRANCH" "$WORK" -- true
bad "name with a slash" net izi/shot "$BRANCH" "$WORK" -- true
bad "name starting with a dash" net -shot "$BRANCH" "$WORK" -- true
bad "empty name" net "" "$BRANCH" "$WORK" -- true
bad "missing --" net izi-shot-7 "$BRANCH" "$WORK" true
bad "no command after --" net izi-shot-7 "$BRANCH" "$WORK" --
bad "relative branch dir" net izi-shot-7 branch "$WORK" -- true
bad "no arguments"
# Folders that exist (where the file system allows a colon), so only the character can make these fail.
mkdir -p "$T/a,b"
mkdir -p "$T/a:b" 2>/dev/null || true
bad "branch dir with ':'" nonet izi-shot-7 "$T/a:b" "$WORK" -- true
bad "branch dir with ','" nonet izi-shot-7 "$T/a,b" "$WORK" -- true
bad "work dir with ':'" nonet izi-shot-7 "$BRANCH" "$T/a:b" -- true
bad "work dir with ','" nonet izi-shot-7 "$BRANCH" "$T/a,b" -- true

# INT removes the container
rm -f "$STUB_RM" "$STUB_ARGV"
STUB_SLEEP=30 "$SCRIPT" net izi-shot-8 "$BRANCH" "$WORK" -- true >"$T/out" 2>&1 &
pid=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -e "$STUB_ARGV" ] && break; sleep 0.3; done
kill -TERM "$pid" 2>/dev/null
wait "$pid" 2>/dev/null
grep -q "rm -f izi-shot-8" "$STUB_RM" 2>/dev/null && ok "TERM removes the container" || fail "TERM did not remove the container"
# docker stop first, so the command gets a SIGTERM and 5 s to keep what it did, then the removal.
[ "$(cat "$STUB_RM" 2>/dev/null)" = "$(printf 'stop --time 5 izi-shot-8\nrm -f izi-shot-8')" ] \
  && ok "TERM stops the container (5 s) before removing it" || fail "TERM: wanted stop --time 5 then rm -f, got: $(cat "$STUB_RM" 2>/dev/null)"

# the same for the emulator container
rm -f "$STUB_RM" "$STUB_ARGV"
STUB_SLEEP=30 "$SCRIPT" emulator izi-emu-8 "$BRANCH" "$WORK" -- true >"$T/out" 2>&1 &
pid=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -e "$STUB_ARGV" ] && break; sleep 0.3; done
kill -TERM "$pid" 2>/dev/null
wait "$pid" 2>/dev/null
[ "$(cat "$STUB_RM" 2>/dev/null)" = "$(printf 'stop --time 5 izi-emu-8\nrm -f izi-emu-8')" ] \
  && ok "TERM stops the emulator container (5 s) before removing it" || fail "emulator TERM: wanted stop --time 5 then rm -f, got: $(cat "$STUB_RM" 2>/dev/null)"

# A docker client that still writes after its SIGTERM: run-in-container.sh does not exit while it can write,
# and a hard kill ends it within a bound, so nothing reaches the output after the script has ended.
rm -f "$STUB_RM" "$STUB_ARGV"
STUB_LATE=1 "$SCRIPT" nonet izi-shot-9 - "$WORK" -- true >"$T/late" 2>&1 &
pid=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -e "$STUB_ARGV" ] && break; sleep 0.3; done
start=$SECONDS
kill -TERM "$pid" 2>/dev/null
wait "$pid" 2>/dev/null
rc=$?
took=$((SECONDS - start))
size="$(wc -c <"$T/late")"
sleep 1.5
[ "$rc" -eq 143 ] && ok "late writer: exit 143" || fail "late writer: exit $rc, wanted 143"
[ "$(wc -c <"$T/late")" -eq "$size" ] && ok "late writer: nothing is written after the script ends" \
  || fail "late writer: output grew after the script ended"
[ "$took" -le 6 ] && ok "late writer: ends within the bound (${took} s)" || fail "late writer: took ${took} s"

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
