#!/usr/bin/env bash
# Tests deploy/host/healthcheck.sh with a temp IZI_ROOT, a recording IZI_NOTIFY, a python http.server
# for "up" and a closed port for "down". df and mountpoint are stubs on PATH, so the disk and share
# cases behave the same on Linux and in Git Bash. Leaves no background process behind.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../healthcheck.sh"
for py in python3 python; do
  if "$py" -c 'import http.server' >/dev/null 2>&1; then
    PY="$py"
    break
  fi
done
[ -n "${PY:-}" ] || { echo "error: python3 is required" >&2; exit 2; }

T="$(mktemp -d)"
SERVER_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; fi
  cd /
  rm -rf "$T"
}
trap cleanup EXIT

free_port() { "$PY" -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])'; }

mkdir -p "$T/www" "$T/bin"
echo ok >"$T/www/health"
echo '{"version":"test"}' >"$T/www/version.json"
UP_PORT="$(free_port)"
DOWN_PORT="$(free_port)"
(cd "$T/www" && exec "$PY" -m http.server "$UP_PORT" --bind 127.0.0.1 >/dev/null 2>&1) &
SERVER_PID=$!
for _ in $(seq 1 50); do
  curl -s --max-time 1 -o /dev/null "http://127.0.0.1:$UP_PORT/health" && break
  sleep 0.2
done

cat >"$T/notify" <<'STUB'
#!/bin/sh
printf '%s\n' "$1" >>"$IZI_TEST_MSGS"
STUB
# df stub: percentage from $T/pct; mountpoint stub: succeeds unless the path is listed in $T/unmounted.
cat >"$T/bin/df" <<'STUB'
#!/bin/sh
printf 'Use%%\n %s%%\n' "$(cat "$IZI_TEST_DIR/pct")"
STUB
cat >"$T/bin/mountpoint" <<'STUB'
#!/bin/sh
for a; do p="$a"; done
! grep -qx -- "$p" "$IZI_TEST_DIR/unmounted" 2>/dev/null
STUB
chmod +x "$T/notify" "$T/bin/df" "$T/bin/mountpoint"

export IZI_TEST_DIR="$T" IZI_TEST_MSGS="$T/msgs"
export IZI_ROOT="$T/root" IZI_STATE_DIR="$T/state" IZI_NOTIFY="$T/notify"
export IZI_DISK_MOUNTS="/" IZI_BACKUP_SHARE="$T/share"
export PATH="$T/bin:$PATH"

fails=0
pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1" >&2; fails=$((fails + 1)); }
count() { [ -f "$T/msgs" ] && wc -l <"$T/msgs" | tr -d ' ' || echo 0; }
last() { tail -n 1 "$T/msgs" 2>/dev/null; }
run() { # run <n>: n runs, each must exit 0
  local i
  for ((i = 0; i < $1; i++)); do
    "$SCRIPT" || { fail "healthcheck exited non-zero"; return 1; }
  done
}
check_last() { # check_last <expected text> <description>
  if [ "$(last)" = "$1" ]; then pass "$2"; else fail "$2: $(last)"; fi
}
expect_count() { # expect_count <n> <description>
  local got
  got="$(count)"
  if [ "$got" = "$1" ]; then pass "$2"; else fail "$2 (expected $1 messages, got $got)"; fi
}
reset() { # fresh state; $1 = port for beta (empty: no beta deployed)
  rm -rf "$IZI_ROOT" "$IZI_STATE_DIR" "$T/msgs" "$T/unmounted"
  mkdir -p "$IZI_ROOT" "$T/share"
  echo 10 >"$T/pct"
  [ -z "${1:-}" ] || { mkdir -p "$IZI_ROOT/beta"; : >"$IZI_ROOT/beta/deployed.env"; }
  export IZI_HEALTH_PORTS="beta=${1:-$DOWN_PORT}"
  export IZI_WEB_PORTS="beta=$DOWN_PORT"
}

reset ""
run 10
expect_count 0 "no deployed.env: no message after 10 runs"

reset "$DOWN_PORT"
run 4
expect_count 0 "down: runs 1-4 send nothing"
run 1
expect_count 1 "down: run 5 sends one message"
check_last "🔴 beta is down (5 failed checks)" "down message text"
run 15
expect_count 1 "down: runs 6-20 send nothing more"

export IZI_HEALTH_PORTS="beta=$UP_PORT"
run 1
expect_count 2 "up after down: one message"
check_last "🟢 beta is back up" "up message text"
run 1
expect_count 2 "second up: no message"

reset "$DOWN_PORT"
run 4
export IZI_HEALTH_PORTS="beta=$UP_PORT"
run 1
export IZI_HEALTH_PORTS="beta=$DOWN_PORT"
run 4
expect_count 0 "4 failures, 1 success, 4 failures: counter reset, no message"

reset "$DOWN_PORT"
mkdir -p "$IZI_STATE_DIR"
printf 'garbage\n\0\xff failures=abc alerted=7\n' >"$IZI_STATE_DIR/beta.health"
run 1
expect_count 0 "garbage state file: treated as fresh, exit 0"
if grep -qx 'failures=1' "$IZI_STATE_DIR/beta.health"; then pass "garbage state rewritten as failures=1"; else fail "garbage state not rewritten"; fi

# The web is checked only when deployed.env has a WEB_IMAGE_TAG= line; its state is separate from the API's.
reset "$UP_PORT"
run 10
expect_count 0 "no web line, web port down: no message after 10 runs"

reset "$UP_PORT"
echo "WEB_IMAGE_TAG=v0.0.1" >"$IZI_ROOT/beta/deployed.env"
run 4
expect_count 0 "web down: runs 1-4 send nothing"
run 1
expect_count 1 "web down: run 5 sends one message"
check_last "🔴 beta web is down (5 failed checks)" "web down message text"
run 15
expect_count 1 "web down: runs 6-20 send nothing more"
export IZI_WEB_PORTS="beta=$UP_PORT"
run 1
expect_count 2 "web up after down: one message"
check_last "🟢 beta web is back up" "web up message text"
run 1
expect_count 2 "web second up: no message"

reset "$UP_PORT"
echo "WEB_IMAGE_TAG=v0.0.1" >"$IZI_ROOT/beta/deployed.env"
run 3
if grep -qx 'failures=0' "$IZI_STATE_DIR/beta.health" && grep -qx 'failures=3' "$IZI_STATE_DIR/beta-web.health"; then pass "web and API keep separate state"; else fail "web and API state mixed"; fi

reset "$DOWN_PORT"
echo "WEB_IMAGE_TAG=v0.0.1" >"$IZI_ROOT/beta/deployed.env"
run 5
expect_count 2 "API and web both down: run 5 sends two messages"
if [ "$(head -n 1 "$T/msgs")" = "🔴 beta is down (5 failed checks)" ] && [ "$(last)" = "🔴 beta web is down (5 failed checks)" ]; then pass "both messages present, API first"; else fail "both messages missing"; fi

reset ""
echo 85 >"$T/pct"
run 3
expect_count 1 "disk 85%: one message across 3 runs"
check_last "⚠️ disk / at 85%" "disk message text"
echo 70 >"$T/pct"
run 1
expect_count 1 "disk 70%: cleared, no message"
echo 85 >"$T/pct"
run 2
expect_count 2 "disk 85% again: a new message"

reset ""
echo "$T/share" >"$T/unmounted"
run 3
expect_count 1 "unmounted share: one message across 3 runs"
check_last "⚠️ $T/share is not mounted" "share message text"
: >"$T/unmounted"
run 1
echo "$T/share" >"$T/unmounted"
run 1
expect_count 2 "share mounted then unmounted again: a new message"

# The share's disk check is skipped while it is unmounted.
reset ""
export IZI_DISK_MOUNTS="$T/share"
echo 95 >"$T/pct"
echo "$T/share" >"$T/unmounted"
run 2
expect_count 1 "unmounted share: its disk check is skipped (share message only)"
export IZI_DISK_MOUNTS="/"

# A hanging mountpoint (dead NFS) counts as not mounted and must not stall the run.
reset ""
cp "$T/bin/mountpoint" "$T/mountpoint.ok"
printf '#!/bin/sh
exec sleep 30
' >"$T/bin/mountpoint"
start=$SECONDS
IZI_FS_TIMEOUT=1 run 1
if [ $((SECONDS - start)) -lt 5 ]; then pass "hanging mountpoint: run finishes"; else fail "hanging mountpoint: run took too long"; fi
expect_count 1 "hanging mountpoint: share message sent"
cp "$T/mountpoint.ok" "$T/bin/mountpoint"
chmod +x "$T/bin/mountpoint"

# A hanging df is logged and skipped, without a message.
reset ""
cp "$T/bin/df" "$T/df.ok"
printf '#!/bin/sh
exec sleep 30
' >"$T/bin/df"
start=$SECONDS
IZI_FS_TIMEOUT=1 run 1
if [ $((SECONDS - start)) -lt 5 ]; then pass "hanging df: run finishes"; else fail "hanging df: run took too long"; fi
expect_count 0 "hanging df: no message"
cp "$T/df.ok" "$T/bin/df"
chmod +x "$T/bin/df"

if command -v flock >/dev/null 2>&1; then
  # A second run while the lock is held exits 0 and sends nothing.
  reset "$DOWN_PORT"
  mkdir -p "$IZI_STATE_DIR"
  flock "$IZI_STATE_DIR/healthcheck.lock" sleep 5 &
  holder=$!
  sleep 0.5
  run 6
  expect_count 0 "lock held: concurrent runs exit 0 and send nothing"
  pkill -P "$holder" 2>/dev/null
  kill "$holder" 2>/dev/null
  wait "$holder" 2>/dev/null

  # A child that outlives the run (stuck df) must not keep the lock: the next run still counts.
  reset "$DOWN_PORT"
  cp "$T/bin/df" "$T/df.ok"
  cat >"$T/bin/df" <<'STUB'
#!/bin/sh
sleep 20 >/dev/null 2>&1 &
echo $! >"$IZI_TEST_DIR/leakpid"
printf 'Use%%
 10%%
'
STUB
  chmod +x "$T/bin/df"
  run 1
  run 1
  if grep -qx 'failures=2' "$IZI_STATE_DIR/beta.health"; then pass "leaked df child does not hold the lock"; else fail "leaked df child held the lock"; fi
  kill "$(cat "$T/leakpid")" 2>/dev/null
  cp "$T/df.ok" "$T/bin/df"
  chmod +x "$T/bin/df"
else
  echo "skip - lock tests: flock is not available on this platform"
fi

if [ "$fails" -ne 0 ]; then
  echo "$fails check(s) failed" >&2
  exit 1
fi
echo "all healthcheck checks passed"
