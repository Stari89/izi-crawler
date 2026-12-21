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

# The stub logs its arguments (one per line) to STUB_ARGV, `docker rm` calls to STUB_RM, and exits with
# STUB_EXIT (default 0). STUB_SLEEP makes `docker run` hang until killed.
STUB="$T/docker"
cat >"$STUB" <<'STUB_EOF'
#!/usr/bin/env bash
if [ "$1" = rm ]; then
  printf '%s\n' "$*" >>"$STUB_RM"
  exit 0
fi
printf '%s\n' "$@" >"$STUB_ARGV"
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
  && has_pair --security-opt no-new-privileges && has_pair -w /work \
  && ok "net passes the fixed flags" || fail "net: a fixed flag is missing"
has izi-crawler-screenshots:local && ok "default image" || fail "default image missing"
tail -n 2 "$STUB_ARGV" | tr '\n' ' ' | grep -qF 'echo hi' && ok "the command comes last" || fail "command not last"

# nonet mode
run nonet izi-shot-2 "$BRANCH" "$WORK" -- echo hi
rc=$?
[ "$rc" -eq 0 ] || fail "nonet: exit $rc, wanted 0"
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

# nothing dangerous, either mode
for mode in net nonet; do
  run "$mode" izi-shot-5 "$BRANCH" "$WORK" -- true
  for bad in docker.sock /srv/izi-crawler/android --env EXPO_TOKEN --privileged; do
    if grep -qF -- "$bad" "$STUB_ARGV"; then fail "$mode: arguments contain $bad"; else ok "$mode: no $bad"; fi
  done
  # the only -e is the npm cache setting, and only in net mode
  others="$(grep -xF -A1 -- -e "$STUB_ARGV" | grep -v -e '^-e$' -e '^--$' -e '^npm_config_cache=/cache/npm$' || true)"
  [ -z "$others" ] && ok "$mode: no other -e" || fail "$mode: unexpected -e $others"
done

# exit code passes through
STUB_EXIT=7 run net izi-shot-6 "$BRANCH" "$WORK" -- false
rc=$?
[ "$rc" -eq 7 ] && ok "exit code 7 passes through" || fail "exit $rc, wanted 7"

# bad arguments: exit 2, docker never called
bad() {
  local why="$1"
  shift
  run "$@"
  local rc=$?
  if [ "$rc" -eq 2 ] && [ ! -e "$STUB_ARGV" ]; then ok "$why"; else fail "$why (exit $rc, docker called: $([ -e "$STUB_ARGV" ] && echo yes || echo no))"; fi
}
bad "relative work dir" net izi-shot-7 "$BRANCH" work -- true
bad "missing work dir" net izi-shot-7 "$BRANCH" "$T/nope" -- true
bad "mode other than net/nonet" host izi-shot-7 "$BRANCH" "$WORK" -- true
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

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
