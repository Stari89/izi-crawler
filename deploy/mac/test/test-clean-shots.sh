#!/usr/bin/env bash
# Tests deploy/mac/clean-shots.sh with stubs for id, pgrep, ps, kill, sleep and xcrun on PATH: no real
# process but the stubbed xcrun is looked at or signalled and no simulator touched. Works in Git Bash, on Linux and on macOS
# (bash 3.2); the cases with links are skipped where ln -s makes a copy (Git Bash by default).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../clean-shots.sh"

T="$(cd "$(mktemp -d)" && pwd -P)"
cleanup() {
  cd /
  chmod -R u+rwX "$T" 2>/dev/null
  rm -rf "$T"
}
trap cleanup EXIT

FAILS=0
fail() {
  echo "FAIL: $*"
  FAILS=$((FAILS + 1))
}
ok() { echo "ok: $*"; }
# expect <description> <command...>: ok when the command succeeds, FAIL otherwise.
expect() {
  local desc="$1"
  shift
  if "$@"; then ok "$desc"; else fail "$desc"; fi
}
has() { grep -qF -- "$2" "$1"; }
lacks() { ! grep -qF -- "$2" "$1"; }
not_running() { ! kill -0 "$1" 2>/dev/null; }
gone() { [ ! -e "$1" ] && [ ! -L "$1" ]; }

# The stubbed machine. $T/procs: "pid|ppid|pgid|command", the processes of the user. $T/dead: the pids that
# have ended. A pid in neither is the script itself or one of its subshells: group 500, child of the step's
# shell (900). A ppid of SELF is the script's own pid, from $T/self. pgrep matches its pattern against the commands, as pgrep -f does. kill ends a process, but
# for TERM not one named in STUB_STUBBORN and for KILL not one named in STUB_IMMORTAL.
mkdir -p "$T/bin"
cat >"$T/bin/id" <<'EOF'
#!/usr/bin/env bash
echo 501
EOF
cat >"$T/bin/pgrep" <<'EOF'
#!/usr/bin/env bash
echo "pgrep $*" >>"$STUB_LOG"
pattern="${!#}"
status=1
while IFS='|' read -r pid ppid pgid command; do
  grep -qx "$pid" "$STUB_DEAD" && continue
  if printf '%s\n' "$command" | grep -Eq -- "$pattern"; then
    echo "$pid"
    status=0
  fi
done <"$STUB_PROCS"
exit "$status"
EOF
cat >"$T/bin/ps" <<'EOF'
#!/usr/bin/env bash
field='' want=''
while [ "$#" -gt 0 ]; do
  case $1 in
    -o) field="${2%=}" && shift ;;
    -p) want="$2" && shift ;;
  esac
  shift
done
grep -qx "$want" "$STUB_DEAD" && exit 1
ppid=900 pgid=500 command='bash clean-shots.sh' state=S
[ "$want" != 900 ] || ppid=1
while IFS='|' read -r p pp pg c; do
  [ "$p" = "$want" ] && ppid=$pp pgid=$pg command=$c
done <"$STUB_PROCS"
[ "$ppid" != SELF ] || ppid="$(cat "$STUB_SELF")"
case $field in
  ppid) echo "  $ppid" ;;
  pgid) echo "  $pgid" ;;
  command) echo "$command" ;;
  stat) echo "$state" ;;
esac
EOF
cat >"$T/bin/kill" <<'EOF'
#!/usr/bin/env bash
echo "kill $*" >>"$STUB_LOG"
case "$1" in
  -TERM) case " ${STUB_STUBBORN:-} " in *" $2 "*) exit 0 ;; esac ;;
  -KILL) case " ${STUB_IMMORTAL:-} " in *" $2 "*) exit 0 ;; esac ;;
esac
echo "$2" >>"$STUB_DEAD"
EOF
# Any sleep is short here, but not nothing: xcrun is a real process, which needs some real time to end.
REAL_SLEEP="$(command -v sleep)"
cat >"$T/bin/sleep" <<'EOF'
#!/usr/bin/env bash
echo "sleep $*" >>"$STUB_LOG"
exec "$REAL_SLEEP" 0.05
EOF
# STUB_XCRUN_HANGS: it does not come back, and with "stubborn" it ignores SIGTERM too.
cat >"$T/bin/xcrun" <<'EOF'
#!/usr/bin/env bash
echo "xcrun $*" >>"$STUB_LOG"
if [ -n "${STUB_XCRUN_HANGS:-}" ]; then
  [ "$STUB_XCRUN_HANGS" != stubborn ] || trap '' TERM
  echo "$$" >"$STUB_XCRUN_PID"
  exec "$REAL_SLEEP" 60
fi
[ -z "${STUB_XCRUN_FAILS:-}" ]
EOF
chmod +x "$T/bin/"*

# fresh: a new set of runner folders, a home, a temp folder and an empty process table.
fresh() {
  chmod -R u+rwX "$T/m" 2>/dev/null
  rm -rf "$T/m"
  M="$T/m"
  RT="$M/_temp"
  WS="$M/workspace"
  WORK="$RT/screenshots-ios"
  CACHE="$M/home/izi-shots/expo-go"
  mkdir -p "$WORK/app/src" "$WS/branch" "$M/home" "$M/tmp" "$M/outside"
  : >"$M/procs"
  : >"$M/dead"
}
# run <name> <args...>: output in $T/<name>.out, stub calls in $T/<name>.log, exit status in rc.
run() {
  local name="$1"
  shift
  : >"$T/$name.log"
  # shellcheck disable=SC2016 # expanded by the inner shell
  PATH="$T/bin:$PATH" HOME="$M/home" TMPDIR="$M/tmp" RUNNER_TEMP="$RT" GITHUB_WORKSPACE="$WS" \
    STUB_LOG="$T/$name.log" STUB_PROCS="$M/procs" STUB_DEAD="$M/dead" STUB_SELF="$T/self" \
    STUB_XCRUN_PID="$T/xcrun.pid" REAL_SLEEP="$REAL_SLEEP" \
    bash -c 'echo "$$" >"$STUB_SELF" && exec bash "$@"' _ "$SCRIPT" "$@" >"$T/$name.out" 2>&1
  rc=$?
}

# Processes: the leftovers go, the runner and the job that is cleaning stay. The runner may start its steps
# without a process group of their own, so a leftover can be in the script's group (905, and 910, which the same
# step started). 908 and 909 are the script's own child and grandchild.
fresh
cat >"$M/procs" <<EOF
101|1|101|npm exec expo start --go --port 8081
102|1|102|/Users/x/tools/node/bin/node /Users/x/node_modules/metro/worker.js
103|1|103|/usr/bin/xcodebuild test -scheme Hinge
104|1|104|/bin/sh $WORK/app/src/node_modules/.bin/watcher
105|1|105|/usr/sbin/cfprefsd agent
900|901|900|bash -e $WORK/step.sh
901|902|901|/Users/x/actions-runner/bin/Runner.Worker spawnclient $WORK
902|903|901|/Users/x/actions-runner/bin/Runner.Listener run $WORK
903|904|903|/bin/bash /Users/x/actions-runner/run-helper.sh $WORK
904|1|904|/bin/bash ./run.sh $WORK
905|1|500|node $WORK/in-our-group.js
908|SELF|500|bash clean-shots.sh $WORK
909|908|500|pgrep -u 501 -f $WORK
910|900|500|node $WORK/same-step.js
906|1|906|/Users/x/actions-runner/bin/Runner.Worker expo start
907|1|907|/bin/bash /Users/x/actions-runner/run.sh xcodebuild
EOF
STUB_STUBBORN=103 run procs "$WORK"
expect "it succeeds" [ "$rc" -eq 0 ]
for pid in 101 102 103 104 905 910; do
  expect "SIGTERM to leftover $pid" has "$T/procs.log" "kill -TERM $pid"
done
expect "SIGKILL to the one that ignored SIGTERM" has "$T/procs.log" "kill -KILL 103"
expect "SIGKILL to no other" [ "$(grep -c '^kill -KILL' "$T/procs.log")" -eq 1 ]
expect "after 3 s" has "$T/procs.log" "sleep 3"
for pid in 105 900 901 902 903 904 906 907 908 909; do
  expect "$pid is left alone" lacks "$T/procs.log" " $pid"
done
expect "only this user's processes are asked for" [ "$(grep -c '^pgrep ' "$T/procs.log")" -eq "$(grep -c '^pgrep -u 501 -f ' "$T/procs.log")" ]
expect "simulators are shut down" has "$T/procs.log" "xcrun simctl shutdown all"

fresh
run idle "$WORK"
expect "with nothing to end it succeeds" [ "$rc" -eq 0 ]
expect "signals nothing" lacks "$T/idle.log" "kill "
expect "and does not wait for any to end" lacks "$T/idle.log" "sleep 3"

fresh
echo "101|1|101|expo start" >"$M/procs"
STUB_STUBBORN=101 STUB_IMMORTAL=101 run immortal "$WORK"
expect "a process that survives SIGKILL fails the run" [ "$rc" -eq 1 ]
expect "and is named" has "$T/immortal.out" "error: processes: 101 is still running"
expect "and the folders still go" gone "$WORK"

# The work folders.
fresh
mkdir -p "$WORK/app/src/locked" && echo x >"$WORK/app/src/locked/file"
chmod 000 "$WORK/app/src/locked"
# macOS's chmod takes a -- after the mode for a file name.
cat >"$T/bin/chmod" <<EOF
#!/usr/bin/env bash
echo "chmod \$*" >>"\$STUB_LOG"
PATH="$PATH" exec chmod "\$@"
EOF
chmod +x "$T/bin/chmod"
run dirs "$WORK" "$WS/branch"
rm -f "$T/bin/chmod"
expect "it succeeds" [ "$rc" -eq 0 ]
expect "a work folder with a 000 folder in it is removed" gone "$WORK"
expect "so is the second" gone "$WS/branch"
expect "modes are opened without --" has "$T/dirs.log" "chmod -R u+rwX $WORK"
expect "their roots stay" [ -d "$RT" ]
run absent "$WORK" "$WS/branch/"
expect "folders that are not there are fine" [ "$rc" -eq 0 ]

# What is refused: exit 2 and nothing done.
fresh
for bad in / /Users/shots-runner "$RT" "$WS/" "$M/home" "$RT/../outside" "screenshots-ios" ""; do
  run refused "$WORK" "$bad"
  expect "'$bad' is refused with 2" [ "$rc" -eq 2 ]
  expect "'$bad' is named" has "$T/refused.out" "error: $bad is outside the runner's folders"
  expect "'$bad': nothing is done" [ ! -s "$T/refused.log" ]
  expect "'$bad': the good folder stays" [ -d "$WORK" ]
done
run none
expect "no argument is a usage error" [ "$rc" -eq 2 ]
run onlycache --expo-go "$CACHE"
expect "a cache and no work folder is a usage error" [ "$rc" -eq 2 ]
run nocache "$WORK" --expo-go
expect "--expo-go without a folder is a usage error" [ "$rc" -eq 2 ]
for dir in "$M/outside" "$M/home" "$M/home/../outside" "izi-shots" /; do
  mkdir -p "$M/outside"
  run badcache --expo-go "$dir" "$WORK"
  expect "cache '$dir' is refused with 2" [ "$rc" -eq 2 ]
  expect "cache '$dir' is named" has "$T/badcache.out" "error: $dir is outside the user's home"
  expect "cache '$dir': nothing is done" [ ! -s "$T/badcache.log" ]
  expect "cache '$dir': the work folder stays" [ -d "$WORK" ]
done

# Each part runs when another failed.
fresh
STUB_XCRUN_FAILS=1 run xcrun "$WORK" "$WS/branch"
expect "a failing xcrun exits 1" [ "$rc" -eq 1 ]
expect "and says so" has "$T/xcrun.out" "error: simulators: "
expect "and the folders still go" gone "$WORK"
expect "both of them" gone "$WS/branch"

for how in plain stubborn; do
  fresh
  mkdir -p "$CACHE/Exponent-58.0.9.app" "$CACHE/Exponent-58.0.10.app"
  touch -t 202601010000 "$CACHE/Exponent-58.0.10.app"
  rm -f "$T/xcrun.pid"
  before=$SECONDS
  STUB_XCRUN_HANGS=$how run hang --expo-go "$CACHE" "$WORK"
  expect "an xcrun that hangs ($how) exits 1" [ "$rc" -eq 1 ]
  expect "and is not waited for" [ "$((SECONDS - before))" -lt 50 ]
  expect "and is named" has "$T/hang.out" "error: simulators: xcrun simctl shutdown all did not end within 60 s"
  expect "with one error" [ "$(grep -c '^error: ' "$T/hang.out")" -eq 1 ]
  expect "and is ended" not_running "$(cat "$T/xcrun.pid")"
  expect "and the folders still go" gone "$WORK"
  expect "and the cache is still thinned" gone "$CACHE/Exponent-58.0.10.app"
done

fresh
cat >"$T/bin/rm" <<EOF
#!/usr/bin/env bash
case "\$*" in *"$WORK") exit 1 ;; esac
PATH="$PATH" exec rm "\$@"
EOF
chmod +x "$T/bin/rm"
run stays "$WORK" "$WS/branch"
rm -f "$T/bin/rm"
expect "a folder that stays fails the run" [ "$rc" -eq 1 ]
expect "and is named" has "$T/stays.out" "error: work folder: $WORK is still there"
expect "and the next folder still goes" gone "$WS/branch"

# The shooter's temporary folders.
fresh
mkdir -p "$M/tmp/shoot-ios-abc" "$M/tmp/simulator-shot-def" "$M/tmp/other"
echo log >"$M/tmp/shoot-ios-abc/metro.log"
run tmp "$WORK"
expect "it succeeds" [ "$rc" -eq 0 ]
expect "the shooter's temporary folder goes" gone "$M/tmp/shoot-ios-abc"
expect "so does a screenshot's" gone "$M/tmp/simulator-shot-def"
expect "another folder stays" [ -d "$M/tmp/other" ]

# The Expo Go cache: the newest client stays, and downloads under a day old.
fresh
mkdir -p "$CACHE/Exponent-58.0.9.app" "$CACHE/Exponent-58.0.10.app" "$CACHE/Exponent-57.0.3.app" \
  "$CACHE/Exponent-58.0.11.app.part-1-ab" "$CACHE/Exponent-58.0.12.app.part-2-cd"
echo x >"$CACHE/Exponent-57.0.3.app/Info.plist"
echo x >"$CACHE/Exponent-58.0.11.app.part-1-ab/Info.plist"
echo x >"$CACHE/Exponent-58.0.11.tar.gz.part"
echo x >"$CACHE/Exponent-58.0.12.tar.gz.part"
echo x >"$CACHE/Expo-Go-58.0.7.apk"
touch -t 202601010000 "$CACHE/Exponent-58.0.10.app" "$CACHE/Exponent-58.0.11.app.part-1-ab" \
  "$CACHE/Exponent-58.0.11.tar.gz.part"
touch -t 202602010000 "$CACHE/Exponent-57.0.3.app"
run cache --expo-go "$CACHE" "$WORK"
expect "it succeeds" [ "$rc" -eq 0 ]
expect "the newest client by time stays" [ -d "$CACHE/Exponent-58.0.9.app" ]
expect "an older one goes" gone "$CACHE/Exponent-58.0.10.app"
expect "and the other" gone "$CACHE/Exponent-57.0.3.app"
expect "an old partial folder goes" gone "$CACHE/Exponent-58.0.11.app.part-1-ab"
expect "an old partial download goes" gone "$CACHE/Exponent-58.0.11.tar.gz.part"
expect "a new partial folder stays" [ -d "$CACHE/Exponent-58.0.12.app.part-2-cd" ]
expect "a new partial download stays" [ -f "$CACHE/Exponent-58.0.12.tar.gz.part" ]
expect "anything else stays" [ -f "$CACHE/Expo-Go-58.0.7.apk" ]

fresh
run emptycache --expo-go "$CACHE" "$WORK"
expect "no cache yet is fine" [ "$rc" -eq 0 ]

# Links.
fresh
if ln -s "$M/outside" "$M/probe" 2>/dev/null && [ -L "$M/probe" ]; then
  echo keep >"$M/outside/file"
  rm -rf "$WORK"
  ln -s "$M/outside" "$WORK"
  run link "$WORK"
  expect "a linked work folder is fine" [ "$rc" -eq 0 ]
  expect "the link goes" gone "$WORK"
  expect "what it pointed to stays" [ -f "$M/outside/file" ]

  ln -s "$M/outside" "$WORK"
  mkdir -p "$M/outside/app"
  run through "$WORK/app"
  expect "a path through a link that leaves is refused" [ "$rc" -eq 2 ]
  expect "and what is behind it stays" [ -d "$M/outside/app" ]

  mkdir -p "$M/home/izi-shots"
  ln -s "$M/outside" "$CACHE"
  mkdir -p "$M/outside/Exponent-58.0.1.app" "$M/outside/Exponent-58.0.2.app"
  run linkcache --expo-go "$CACHE" "$WS/branch"
  expect "a linked cache fails the run" [ "$rc" -eq 1 ]
  expect "and is named" has "$T/linkcache.out" "error: expo go cache: $CACHE is a link"
  expect "and nothing behind it goes" [ -d "$M/outside/Exponent-58.0.1.app" ]

  rm -f "$CACHE"
  mkdir -p "$CACHE/Exponent-58.0.9.app"
  touch -t 202601010000 "$CACHE/Exponent-58.0.9.app"
  ln -s "$M/outside" "$CACHE/Exponent-99.0.0.app"
  run linkclient --expo-go "$CACHE" "$WS/branch"
  expect "a link named like a client goes" gone "$CACHE/Exponent-99.0.0.app"
  expect "it does not count as the newest" [ -d "$CACHE/Exponent-58.0.9.app" ]
  expect "and is not followed" [ -f "$M/outside/file" ]
else
  echo "skip: the cases with links (ln -s makes no link here)"
fi

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
