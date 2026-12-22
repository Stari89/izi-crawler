#!/usr/bin/env bash
# Tests deploy/mac/install-runner.sh in dry run, with stubs for sudo, launchctl, curl, shasum and tar, the
# checks that keep the two runners out of each other's homes (and setup-shots-user.sh's), and that the two
# runners' plists differ only where they must. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../install-runner.sh"
PLIST_GHA="com.github.actions-runner.izi-crawler.plist"
PLIST_SHOTS="com.github.actions-runner.izi-crawler-shots.plist"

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
# expect <description> <command...>: ok when the command succeeds, FAIL otherwise.
expect() {
  local desc="$1"
  shift
  if "$@"; then ok "$desc"; else fail "$desc"; fi
}
has() { grep -qF -- "$2" "$1"; }
lacks() { ! grep -qF -- "$2" "$1"; }
# leaves_alone <file> <user> <plist> <name> <label>: no command there is for that runner: none runs as its user or makes
# its folder, installs or starts its service, or registers its name or label. Not the bare names: the script
# prints the folder it lies in too, and a checkout may be in that user's home.
leaves_alone() {
  local text
  # A space at each line's end, so that a name there is seen whole.
  sed 's/$/ /' "$1" >"$T/lines"
  for text in "sudo -u $2 " "mkdir -p /Users/$2/" "/$3 " "system/${3%.plist} " "--name $4 " "--labels $5 "; do
    if has "$T/lines" "$text"; then return 1; fi
  done
}

# Every stub records its call. sudo answers the script's checks: the toolchain is there, the runner is
# downloaded and registered only with STUB_INSTALLED, and no user can open the other's home except for the
# one test named in STUB_OPEN. pgrep, asked as root, exits with STUB_PGREP: 1, no job of shots-runner runs,
# unless a test says otherwise.
mkdir -p "$T/bin"
cat >"$T/bin/sudo" <<'EOF'
#!/usr/bin/env bash
echo "sudo $*" >>"$STUB_LOG"
case "$*" in
  *" test -"[rx]" /Users/"*-runner) [ "$*" = "${STUB_OPEN:-}" ] ;;
  *" test -f "*/tools/env.sh) exit 0 ;;
  *" test "*) [ -n "${STUB_INSTALLED:-}" ] ;;
  *" shasum "*) cat >>"$STUB_LOG" ;;
  "pgrep "*) exit "${STUB_PGREP:-1}" ;;
esac
EOF
for stub in launchctl curl shasum tar; do
  # shellcheck disable=SC2016 # expanded when the stub runs
  printf '#!/usr/bin/env bash\necho "%s $*" >>"$STUB_LOG"\n' "$stub" >"$T/bin/$stub"
done
# id: this Mac has both users, except for the one in STUB_NO_USER. setup-shots-user.sh asks who runs it.
cat >"$T/bin/id" <<'EOF'
#!/usr/bin/env bash
if [ "${1:-}" = -un ]; then echo "$STUB_ME"; fi
case " $* " in *" ${STUB_NO_USER:-/} "*) exit 1 ;; esac
EOF
chmod +x "$T/bin/"*

# run <name> <args...>: output in $T/<name>.out, stub calls in $T/<name>.log, exit status in rc.
run() {
  local name="$1"
  shift
  : >"$T/$name.log"
  PATH="$T/bin:$PATH" STUB_LOG="$T/$name.log" IZI_DRY_RUN=1 bash "$SCRIPT" "$@" >"$T/$name.out" 2>&1
  rc=$?
}
# Only the three checks may reach sudo; no other stub may run at all.
changed_nothing() { ! grep -vqE '^sudo -u [a-z-]+ -H test ' "$T/$1.log"; }

run default
expect "no argument succeeds" [ "$rc" -eq 0 ]
expect "no argument changes nothing" changed_nothing default
run gha gha-runner
expect "gha-runner succeeds" [ "$rc" -eq 0 ]
expect "no argument and gha-runner print the same commands" cmp -s "$T/default.out" "$T/gha.out"
expect "gha-runner registers as mac-mini with the label mac" has "$T/gha.out" "--name mac-mini --labels mac --work _work"
expect "gha-runner installs in its own folder" has "$T/gha.out" "/Users/gha-runner/actions-runner"
expect "gha-runner installs the first plist" has "$T/gha.out" "/Library/LaunchDaemons/$PLIST_GHA"
expect "gha-runner starts its own service" has "$T/gha.out" "+ sudo launchctl bootstrap system /Library/LaunchDaemons/$PLIST_GHA"
expect "gha-runner keeps GEM_HOME in .env" has "$T/gha.out" 'GEM_HOME=%s'
expect "gha-runner does nothing for the screenshots runner" leaves_alone "$T/gha.out" shots-runner "$PLIST_SHOTS" mac-shots mac-shots
expect "gha-runner checks nothing as the screenshots runner" leaves_alone "$T/gha.log" shots-runner "$PLIST_SHOTS" mac-shots mac-shots

run shots shots-runner
expect "shots-runner succeeds" [ "$rc" -eq 0 ]
expect "shots-runner changes nothing" changed_nothing shots
expect "shots-runner registers as mac-shots" has "$T/shots.out" "--name mac-shots --labels mac-shots --work _work"
expect "shots-runner installs in its own folder" has "$T/shots.out" "/Users/shots-runner/actions-runner"
expect "shots-runner installs the second plist" has "$T/shots.out" "/Library/LaunchDaemons/$PLIST_SHOTS"
expect "shots-runner starts its own service" has "$T/shots.out" "+ sudo launchctl bootstrap system /Library/LaunchDaemons/$PLIST_SHOTS"
expect "shots-runner stops only its own service" has "$T/shots.out" "+ sudo launchctl bootout system/${PLIST_SHOTS%.plist}"
expect "shots-runner has no GEM_HOME" lacks "$T/shots.out" "GEM_HOME"
expect "shots-runner does nothing for gha-runner" leaves_alone "$T/shots.out" gha-runner "$PLIST_GHA" mac-mini mac
version="$(sed -n 's/^RUNNER_VERSION=//p' "$SCRIPT")"
sha="$(sed -n 's/^RUNNER_SHA256=//p' "$SCRIPT")"
expect "shots-runner downloads the pinned version" has "$T/shots.out" "/download/v$version/actions-runner-osx-arm64-$version.tar.gz"

# The checksum reaches shasum on stdin, which a dry run cannot show: a real run, where sudo (stubbed) takes
# every command that would change something.
: >"$T/real.log"
PATH="$T/bin:$PATH" STUB_LOG="$T/real.log" bash "$SCRIPT" shots-runner >"$T/real.out" 2>&1
rc=$?
expect "a stubbed real run succeeds" [ "$rc" -eq 0 ]
expect "shots-runner checks the pinned checksum" has "$T/real.log" "$sha  /Users/shots-runner/actions-runner/"

# A second run downloads and registers nothing.
STUB_INSTALLED=1 run again shots-runner
expect "a second run succeeds" [ "$rc" -eq 0 ]
expect "a second run downloads nothing" lacks "$T/again.out" "curl"
expect "a second run registers nothing" lacks "$T/again.out" "config.sh \"\$@\""

# A dry run neither reads nor deletes a token file.
echo "reg-SECRET-123" >"$T/token"
RUNNER_TOKEN_FILE="$T/token" run token shots-runner
expect "a dry run keeps the token file" [ -f "$T/token" ]
expect "a dry run does not print the token" lacks "$T/token.out" "reg-SECRET-123"

# A token file is refused while a job of shots-runner runs: branch code could read the token in the process
# list. Real runs, where sudo (stubbed) takes every command that would change something.
# real <name> <runner>: as run, but not dry, with the token file.
real() {
  : >"$T/$1.log"
  echo "reg-SECRET-123" >"$T/token"
  PATH="$T/bin:$PATH" STUB_LOG="$T/$1.log" RUNNER_TOKEN_FILE="$T/token" bash "$SCRIPT" "$2" >"$T/$1.out" 2>&1
  rc=$?
}
for runner in gha-runner shots-runner; do
  STUB_PGREP=0 real busy "$runner"
  expect "$runner, a token file during a job: fails" [ "$rc" -eq 1 ]
  expect "$runner, a token file during a job: says why" has "$T/busy.out" "error: a job of shots-runner is running"
  expect "$runner, a token file during a job: keeps the file" [ -f "$T/token" ]
  expect "$runner, a token file during a job: registers nothing" lacks "$T/busy.log" "config.sh \"\$@\""
  expect "$runner, a token file during a job: the token is in no command" lacks "$T/busy.log" "reg-SECRET-123"
  expect "$runner: only the processes of shots-runner are asked for" has "$T/busy.log" "sudo pgrep -u shots-runner -f [R]unner[.]Worker"

  STUB_PGREP=3 real unsure "$runner"
  expect "$runner, pgrep fails: refused too" [ "$rc" -eq 1 ]
  expect "$runner, pgrep fails: says so" has "$T/unsure.out" "error: cannot tell whether a job of shots-runner is running"
  expect "$runner, pgrep fails: the token is in no command" lacks "$T/unsure.log" "reg-SECRET-123"

  real idle "$runner"
  expect "$runner, a token file and no job: succeeds" [ "$rc" -eq 0 ]
  expect "$runner, a token file and no job: registers with it" has "$T/idle.log" "--token reg-SECRET-123"
  expect "$runner, a token file and no job: deletes the file" [ ! -e "$T/token" ]
done
STUB_NO_USER=shots-runner STUB_PGREP=2 real nouser gha-runner
expect "without a user shots-runner a token file is fine" [ "$rc" -eq 0 ]
expect "without a user shots-runner it is used" has "$T/nouser.log" "--token reg-SECRET-123"
STUB_PGREP=0 run typed shots-runner
expect "without a token file a running job does not matter" [ "$rc" -eq 0 ]

run bogus bogus
expect "an unknown runner exits 2" [ "$rc" -eq 2 ]
expect "an unknown runner is named" has "$T/bogus.out" "error: unknown runner 'bogus'"
expect "an unknown runner calls nothing" [ ! -s "$T/bogus.log" ]

expect "a dry run does not say the runner started" lacks "$T/shots.out" "Runner started."
expect "a real run says the runner started" has "$T/real.out" "Runner started."

# shots-runner is installed only when neither runner user can open the other's home.
expect "gha-runner is not checked for open homes" lacks "$T/default.log" "test -r /Users"
for open in "shots-runner -r gha-runner" "shots-runner -x gha-runner" "gha-runner -r shots-runner" "gha-runner -x shots-runner"; do
  read -r user flag other <<<"$open"
  : >"$T/open.log"
  PATH="$T/bin:$PATH" STUB_LOG="$T/open.log" STUB_OPEN="-u $user -H test $flag /Users/$other" \
    bash "$SCRIPT" shots-runner >"$T/open.out" 2>&1
  rc=$?
  expect "$user with test $flag on $other's home: fails" [ "$rc" -eq 1 ]
  expect "$user with test $flag on $other's home: names the fix" has "$T/open.out" "sudo chmod 700 /Users/$other"
  expect "$user with test $flag on $other's home: changes nothing" changed_nothing open
done

# setup-shots-user.sh, with a stub for dseditgroup too. IZI_USERS_DIR stands in for /Users.
SETUP="$HERE/../setup-shots-user.sh"
cat >"$T/bin/dseditgroup" <<'EOF'
#!/usr/bin/env bash
echo "dseditgroup $*" >>"$STUB_LOG"
[ -n "${STUB_ADMIN:-}" ]
EOF
chmod +x "$T/bin/dseditgroup"
# setup <name> <user it runs as> <users folder>
setup() {
  : >"$T/$1.log"
  mkdir -p "$T/$1.home"
  PATH="$T/bin:$PATH" HOME="$T/$1.home" STUB_LOG="$T/$1.log" STUB_ME="$2" IZI_USERS_DIR="$3" bash "$SETUP" >"$T/$1.out" 2>&1
  rc=$?
}
mkdir -p "$T/both/gha-runner" "$T/both/shots-runner" "$T/alone/shots-runner"

setup admin admin "$T/both"
expect "as the admin user it succeeds" [ "$rc" -eq 0 ]
for home in gha-runner shots-runner; do
  expect "as the admin user it closes $home's home" has "$T/admin.log" "sudo chmod 700 $T/both/$home"
  expect "as the admin user it says so for $home" has "$T/admin.out" "sudo chmod 700 $T/both/$home"
done
setup alone admin "$T/alone"
expect "without gha-runner's home it is left alone" lacks "$T/alone.log" "$T/alone/gha-runner"

setup readable shots-runner "$T/both"
expect "as shots-runner, an open gha-runner home fails" [ "$rc" -eq 1 ]
expect "and names the fix" has "$T/readable.out" "sudo chmod 700 $T/both/gha-runner"
expect "and installs nothing" [ ! -e "$T/readable.home/tools" ]
expect "and needs no sudo for the check" lacks "$T/readable.log" "sudo"

STUB_ADMIN=1 setup administrator shots-runner "$T/alone"
expect "an administrator shots-runner is refused" [ "$rc" -eq 1 ]
expect "and is told why" has "$T/administrator.out" "shots-runner is an administrator"
expect "and installs nothing as one" [ ! -e "$T/administrator.home/tools" ]
expect "membership of admin is what is checked" has "$T/administrator.log" "dseditgroup -o checkmember -m shots-runner admin"

setup standard shots-runner "$T/alone"
expect "a standard user passes both checks" [ -d "$T/standard.home/tools" ]

# The two plists: the same once the label, the user (and so the paths), PATH and GEM_HOME are set aside.
# Comments are not compared.
plist_body() { sed -e '/<!--.*-->/d' -e '/<!--/,/-->/d' "$HERE/../$1" | sed -e '/<key>PATH<\/key>/{n;s/.*/<string>PATH<\/string>/;}'; }
plist_body "$PLIST_GHA" |
  sed -e '/<key>GEM_HOME<\/key>/{N;d;}' -e 's/com\.github\.actions-runner\.izi-crawler</com.github.actions-runner.izi-crawler-shots</' \
    -e 's/gha-runner/shots-runner/g' >"$T/gha.plist"
plist_body "$PLIST_SHOTS" >"$T/shots.plist"
expect "the plists differ only in label, user, paths, PATH and GEM_HOME" diff "$T/gha.plist" "$T/shots.plist"
path_of() { sed -n '/<key>PATH<\/key>/{n;s/.*<string>\(.*\)<\/string>.*/\1/p;}' "$HERE/../$1"; }
expect "the screenshots runner's PATH has no Homebrew or Ruby" \
  [ "$(path_of "$PLIST_SHOTS")" = "/Users/shots-runner/tools/node/bin:/usr/bin:/bin:/usr/sbin:/sbin" ]
expect "the screenshots plist has no GEM_HOME" lacks "$HERE/../$PLIST_SHOTS" "<key>GEM_HOME</key>"

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
