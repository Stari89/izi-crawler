#!/bin/bash
# Usage: clean-shots.sh [--expo-go <cache>] <work-dir>...
# Ends what the iOS lane of "Screenshots" left on the Mac. Run as shots-runner at the start and at the end of
# the "ios" job. It touches only what belongs to the user it runs as. Four parts, in this order, each run even
# when another failed:
#   1. Processes: this user's leftovers (Metro, xcodebuild, anything whose command line holds a work dir) get
#      SIGTERM, then SIGKILL after 3 s. Never this script, its children or its parents, nor the runner. Its
#      process group is no reason to spare: the runner's steps, and what they left, may all share one.
#   2. Simulators: this user's are shut down (simctl sees no one else's), in 60 s at most.
#   3. Folders: each work dir is removed (a link is removed as a link), and so are the temporary folders of
#      a killed shooter.
#   4. With --expo-go, the Expo Go cache: every Exponent-*.app but the newest (by modification time) goes, and
#      every *.part* leftover older than a day.
# A work dir must be under $RUNNER_TEMP or $GITHUB_WORKSPACE, and the cache inside $HOME: else exit 2 with
# nothing done. Exit 0, or 1 with one "error: <part>: <reason>" line per failure.
# The Mac's /bin/bash is 3.2. Branch code names files here, so no name found on disk is ever printed (a name
# could hold a workflow command), and what chmod and rm say is dropped.
set -u

KILL_AFTER_S=3
SHUTDOWN_LIMIT_S=60
PART_MAX_AGE_MINUTES=$((24 * 60))

usage() {
  echo "usage: clean-shots.sh [--expo-go <cache>] <work-dir>..." >&2
  exit 2
}

cache=''
dirs=()
while [ "$#" -gt 0 ]; do
  case $1 in
    --expo-go)
      [ "$#" -ge 2 ] && [ -n "$2" ] || usage
      cache=$2
      shift 2
      ;;
    *)
      dirs+=("$1")
      shift
      ;;
  esac
done
[ "${#dirs[@]}" -gt 0 ] || usage

# strip <path>: without trailing slashes, so that a link is seen as a link.
strip() {
  local path=$1
  while [ "${path%/}" != "$path" ]; do path=${path%/}; done
  printf '%s' "$path"
}

# real <path>: the absolute path with the links in its folders resolved and its last name kept as it is (so
# that a link there is judged by where it lies). Fails on a relative path and on one with "." or "..".
real() {
  local path rest resolved
  path=$(strip "$1")
  case $path in /*) ;; *) return 1 ;; esac
  case "$path/" in */./* | */../*) return 1 ;; esac
  rest=${path##*/}
  path=${path%/*}
  # A folder that is not there yet (or cannot be entered) stays as written.
  until resolved=$(cd -P -- "${path:-/}" 2>/dev/null && pwd -P); do
    rest=${path##*/}/$rest
    path=${path%/*}
  done
  printf '%s/%s' "${resolved%/}" "$rest"
}

# inside <path> <root>: the path is strictly under the root. An unset root, and "/", hold nothing.
inside() {
  local path root
  [ -n "$2" ] && root=$(cd -P -- "$2" 2>/dev/null && pwd -P) && [ "$root" != / ] || return 1
  path=$(real "$1") || return 1
  case $path in "$root"/?*) return 0 ;; esac
  return 1
}
in_runner_folders() { inside "$1" "${RUNNER_TEMP:-}" || inside "$1" "${GITHUB_WORKSPACE:-}"; }

# Every path is checked before anything is done.
for dir in "${dirs[@]}"; do
  if ! in_runner_folders "$dir"; then
    echo "error: $dir is outside the runner's folders" >&2
    exit 2
  fi
done
if [ -n "$cache" ] && ! inside "$cache" "${HOME:-}"; then
  echo "error: $cache is outside the user's home" >&2
  exit 2
fi

failed=0
failure() {
  echo "error: $*" >&2
  failed=1
}

# 1. Processes.

# of <field> <pid>: that field of the process, nothing when it has ended.
of() { ps -ww -o "$1=" -p "$2" 2>/dev/null | sed 's/^ *//; s/ *$//'; }
# A zombie has ended: only its parent can clear it.
alive() {
  case $(of stat "$1") in '' | Z*) return 1 ;; esac
}
# The runner's own processes, by the command line: run.sh and run-helper.sh are shell scripts, so their
# process is named after the shell.
of_the_runner() {
  case " $1 " in
    *Runner.Listener* | *Runner.Worker* | *[/\ ]run.sh\ * | *[/\ ]run-helper.sh\ *) return 0 ;;
  esac
  return 1
}

# line_of <pid>: " <pid> <its parent> ... ", up to the first process or as far as ps can tell.
line_of() {
  local pid=$1 line=' '
  # A pid seen twice ends the walk too: pids are reused, so a chain read one link at a time can loop.
  while [ -n "$pid" ] && [ "$pid" -gt 1 ]; do
    case "$line" in *" $pid "*) break ;; esac
    line="$line$pid "
    pid=$(of ppid "$pid")
  done
  printf '%s' "$line"
}

end_processes() {
  local uid pid parents pattern found status dir command
  local patterns targets=() left=()

  if [ -z "$(of ppid $$)" ]; then
    failure "processes: cannot read this script's parent; none ended"
    return
  fi
  # This script and its parents: the step that runs it may well name a work dir.
  parents=$(line_of $$)

  patterns=('expo start' 'node .*metro' 'xcodebuild')
  for dir in "${dirs[@]}"; do
    # pgrep reads an extended regular expression.
    patterns+=("$(strip "$dir" | sed 's/[][\.*^$+?(){}|]/\\&/g')")
  done

  uid=$(id -u)
  for pattern in "${patterns[@]}"; do
    found=$(pgrep -u "$uid" -f "$pattern")
    status=$?
    # 1 is "no process matched".
    [ "$status" -le 1 ] || failure "processes: pgrep failed"
    for pid in $found; do
      case "$parents" in *" $pid "*) continue ;; esac
      case " ${targets[*]-} " in *" $pid "*) continue ;; esac
      # What this script started: a subshell of it has its command line, work dirs included.
      case "$(line_of "$pid")" in *" $$ "*) continue ;; esac
      command=$(of command "$pid")
      # It has ended since.
      [ -n "$command" ] || continue
      of_the_runner "$command" && continue
      targets+=("$pid")
    done
  done
  [ "${#targets[@]}" -gt 0 ] || return 0

  echo "processes: ending ${targets[*]}"
  # env: the kill on PATH rather than the shell's own, for the test.
  for pid in "${targets[@]}"; do env kill -TERM "$pid" 2>/dev/null; done
  sleep "$KILL_AFTER_S"
  for pid in "${targets[@]}"; do
    if alive "$pid"; then
      env kill -KILL "$pid" 2>/dev/null
      left+=("$pid")
    fi
  done
  [ "${#left[@]}" -gt 0 ] || return 0
  sleep 1
  for pid in "${left[@]}"; do
    alive "$pid" && failure "processes: $pid is still running"
  done
}
end_processes

# 2. Simulators.

# ends_within <seconds> <pid>: whether that child of this script has ended by then.
ends_within() {
  local seconds=$1
  while kill -0 "$2" 2>/dev/null; do
    [ "$seconds" -gt 0 ] || return 1
    sleep 1
    seconds=$((seconds - 1))
  done
}

# In the background, with a limit: macOS has no timeout command, and the parts below must run even when
# simctl hangs. One that survives SIGKILL is left behind, not waited for.
shut_down_simulators() {
  local pid
  xcrun simctl shutdown all &
  pid=$!
  if ends_within "$SHUTDOWN_LIMIT_S" "$pid"; then
    wait "$pid" || failure "simulators: xcrun simctl shutdown all failed"
    return
  fi
  failure "simulators: xcrun simctl shutdown all did not end within $SHUTDOWN_LIMIT_S s"
  kill -TERM "$pid" 2>/dev/null
  ends_within "$KILL_AFTER_S" "$pid" && return
  kill -KILL "$pid" 2>/dev/null
  ends_within 1 "$pid"
}
shut_down_simulators

# 3. Folders.

# remove <path>: a link as a link; a folder with whatever modes branch code left on it.
remove() {
  if [ -L "$1" ]; then
    rm -f -- "$1" 2>/dev/null
  elif [ -e "$1" ]; then
    # No --: macOS's chmod takes one after the mode for a file name. The path is absolute.
    [ ! -d "$1" ] || chmod -R u+rwX "$1" 2>/dev/null
    rm -rf -- "$1" 2>/dev/null
  fi
  [ ! -e "$1" ] && [ ! -L "$1" ]
}

for dir in "${dirs[@]}"; do
  # Asked again: a process that was still running may have put a link on the way since.
  if ! in_runner_folders "$dir"; then
    failure "work folder: $dir now leads outside the runner's folders; not touched"
    continue
  fi
  remove "$(strip "$dir")" || failure "work folder: $dir is still there"
done

temp=$(strip "${TMPDIR:-/tmp}")
for folder in "$temp"/shoot-ios-* "$temp"/simulator-shot-*; do
  # -O: /tmp is everyone's.
  [ -d "$folder" ] && [ ! -L "$folder" ] && [ -O "$folder" ] || continue
  remove "$folder" || failure "temporary folders: one in $temp is still there"
done

# 4. The Expo Go cache.
clean_expo_go_cache() {
  local folder entry newest='' stuck=0
  folder=$(strip "$cache")
  if [ -L "$folder" ]; then
    failure "expo go cache: $folder is a link; not touched (remove the link)"
    return
  fi
  [ -e "$folder" ] || return 0
  if [ ! -d "$folder" ] || ! inside "$folder" "$HOME"; then
    failure "expo go cache: $folder is not a folder in the user's home; not touched"
    return
  fi
  # A glob that matches nothing stays as written: neither a folder nor a link.
  for entry in "$folder"/Exponent-*.app; do
    [ -d "$entry" ] && [ ! -L "$entry" ] || continue
    if [ -z "$newest" ] || [ "$entry" -nt "$newest" ]; then newest=$entry; fi
  done
  for entry in "$folder"/Exponent-*.app; do
    [ "$entry" != "$newest" ] || continue
    remove "$entry" || stuck=1
  done
  for entry in "$folder"/*.part*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    [ -n "$(find "$entry" -maxdepth 0 -mmin "+$PART_MAX_AGE_MINUTES" 2>/dev/null)" ] || continue
    remove "$entry" || stuck=1
  done
  [ "$stuck" -eq 0 ] || failure "expo go cache: could not remove everything old in $folder"
}
[ -z "$cache" ] || clean_expo_go_cache

exit "$failed"
