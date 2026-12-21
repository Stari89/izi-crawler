#!/usr/bin/env bash
# Tests deploy/screenshots/remove-containers.sh with a stub docker (IZI_DOCKER). Works in Git Bash and on Linux.
# shellcheck disable=SC2015 # `cond && ok || fail`: ok never fails
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../remove-containers.sh"

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }

# The stub: the containers are the lines of STUB_CONTAINERS. `ps -aq --filter label=izi-screenshots` prints
# them (exits 1 when STUB_PS_FAIL is 1). `rm -f <id>...` removes each one, except one named in STUB_BUSY
# (`<id> <n>`: the daemon is still removing it, for the next n calls) or in STUB_STUCK (never goes); either
# makes rm exit 1, as docker does. Every call is logged to STUB_LOG.
STUB="$T/docker"
cat >"$STUB" <<'STUB_EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
case "$*" in
  "ps -aq --filter label=izi-screenshots")
    [ "${STUB_PS_FAIL:-0}" != 1 ] || { echo "Cannot connect to the Docker daemon" >&2; exit 1; }
    cat "$STUB_CONTAINERS"
    ;;
  "rm -f "*)
    shift 2
    rc=0
    for id in "$@"; do
      if grep -qxF -- "$id" "$STUB_STUCK"; then
        echo "Error response from daemon: cannot remove container \"$id\": device or resource busy" >&2
        rc=1
        continue
      fi
      busy="$(awk -v id="$id" '$1 == id { print $2 }' "$STUB_BUSY")"
      if [ -n "$busy" ] && [ "$busy" -gt 0 ]; then
        awk -v id="$id" '$1 == id { $2 = $2 - 1 } { print }' "$STUB_BUSY" >"$STUB_BUSY.new" && mv "$STUB_BUSY.new" "$STUB_BUSY"
        echo "Error response from daemon: removal of container $id is already in progress" >&2
        rc=1
        continue
      fi
      grep -vxF -- "$id" "$STUB_CONTAINERS" >"$STUB_CONTAINERS.new" || true
      mv "$STUB_CONTAINERS.new" "$STUB_CONTAINERS"
      echo "$id"
    done
    exit "$rc"
    ;;
  *)
    echo "stub: unexpected docker $*" >&2
    exit 1
    ;;
esac
STUB_EOF
chmod +x "$STUB"

export IZI_DOCKER="$STUB" STUB_LOG="$T/docker.log" STUB_CONTAINERS="$T/containers" STUB_BUSY="$T/busy"
export STUB_STUCK="$T/stuck" STUB_PS_FAIL=0 IZI_REMOVE_WAIT=3

setup() { # containers: the arguments
  rm -f "$STUB_LOG"
  : >"$STUB_CONTAINERS"
  : >"$STUB_BUSY"
  : >"$STUB_STUCK"
  [ "$#" -eq 0 ] || printf '%s\n' "$@" >"$STUB_CONTAINERS"
  STUB_PS_FAIL=0
}
run() {
  "$SCRIPT" "$@" >"$T/out" 2>"$T/err"
  RC=$?
}
calls() { grep -c -- "$1" "$STUB_LOG" 2>/dev/null || true; }

# 1. Nothing to remove: one look, no rm.
setup
run
[ "$RC" = 0 ] && [ "$(calls '^ps ')" = 1 ] && [ "$(calls '^rm ')" = 0 ] && ok "no container: exit 0, no rm" ||
  fail "no container: rc=$RC, log: $(cat "$STUB_LOG")"

# 2. Two containers go at once.
setup aaa bbb
run
[ "$RC" = 0 ] && [ ! -s "$STUB_CONTAINERS" ] && grep -qx 'rm -f aaa bbb' "$STUB_LOG" && [ ! -s "$T/out" ] &&
  ok "two containers removed, nothing printed" || fail "two containers: rc=$RC, left: $(cat "$STUB_CONTAINERS")"

# 3. One still being removed by the daemon (after a timeout or a cancel): its rm fails twice, then it is gone.
setup aaa bbb
echo 'aaa 2' >"$STUB_BUSY"
IZI_REMOVE_WAIT=15 run
[ "$RC" = 0 ] && [ ! -s "$STUB_CONTAINERS" ] && [ "$(calls '^rm ')" -ge 3 ] &&
  ok "a removal already in progress is waited for" ||
  fail "removal in progress: rc=$RC, left: $(cat "$STUB_CONTAINERS"), err: $(cat "$T/err")"

# 4. One that never goes: exit 1 after the wait, naming it and docker's last word.
setup aaa bbb
echo aaa >"$STUB_STUCK"
began=$SECONDS
run
took=$((SECONDS - began))
[ "$RC" = 1 ] && grep -q 'aaa' "$T/err" && grep -q 'device or resource busy' "$T/err" && [ "$took" -le 6 ] &&
  [ "$(cat "$STUB_CONTAINERS")" = aaa ] && ok "a container that stays: exit 1 within the wait, named" ||
  fail "stuck: rc=$RC, took ${took}s, err: $(cat "$T/err")"

# 5. docker ps failing fails the script, with no rm.
setup aaa
STUB_PS_FAIL=1
run
[ "$RC" != 0 ] && [ "$(calls '^rm ')" = 0 ] && grep -q 'Cannot connect' "$T/err" &&
  ok "a failing docker ps fails" || fail "ps fails: rc=$RC, log: $(cat "$STUB_LOG" 2>/dev/null)"

# 6. A wait that is not a whole number, or an argument: refused before docker is asked.
setup aaa
IZI_REMOVE_WAIT=x run
[ "$RC" = 2 ] && [ ! -e "$STUB_LOG" ] && ok "a bad IZI_REMOVE_WAIT is refused" || fail "bad wait: rc=$RC"
setup aaa
run extra
[ "$RC" = 2 ] && [ ! -e "$STUB_LOG" ] && ok "an argument is refused" || fail "argument: rc=$RC"

if [ "$FAILS" -gt 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
