#!/usr/bin/env bash
# Tests deploy/mac/install-runner.sh in dry run, with stubs for sudo, launchctl, curl, shasum and tar, and
# that the two runners' plists differ only where they must. Works in Git Bash and on Linux.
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

# Every stub records its call. sudo answers the script's three checks: the toolchain is there, and the
# runner is downloaded and registered only with STUB_INSTALLED.
mkdir -p "$T/bin"
cat >"$T/bin/sudo" <<'EOF'
#!/usr/bin/env bash
echo "sudo $*" >>"$STUB_LOG"
case "$*" in
  *" test -f "*/tools/env.sh) exit 0 ;;
  *" test "*) [ -n "${STUB_INSTALLED:-}" ] ;;
  *" shasum "*) cat >>"$STUB_LOG" ;;
esac
EOF
for stub in launchctl curl shasum tar; do
  # shellcheck disable=SC2016 # expanded when the stub runs
  printf '#!/usr/bin/env bash\necho "%s $*" >>"$STUB_LOG"\n' "$stub" >"$T/bin/$stub"
done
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
expect "gha-runner never mentions the screenshots runner" lacks "$T/gha.out" "shots"

run shots shots-runner
expect "shots-runner succeeds" [ "$rc" -eq 0 ]
expect "shots-runner changes nothing" changed_nothing shots
expect "shots-runner registers as mac-shots" has "$T/shots.out" "--name mac-shots --labels mac-shots --work _work"
expect "shots-runner installs in its own folder" has "$T/shots.out" "/Users/shots-runner/actions-runner"
expect "shots-runner installs the second plist" has "$T/shots.out" "/Library/LaunchDaemons/$PLIST_SHOTS"
expect "shots-runner starts its own service" has "$T/shots.out" "+ sudo launchctl bootstrap system /Library/LaunchDaemons/$PLIST_SHOTS"
expect "shots-runner stops only its own service" has "$T/shots.out" "+ sudo launchctl bootout system/${PLIST_SHOTS%.plist}"
expect "shots-runner has no GEM_HOME" lacks "$T/shots.out" "GEM_HOME"
expect "shots-runner never mentions gha-runner" lacks "$T/shots.out" "gha-runner"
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

run bogus bogus
expect "an unknown runner exits 2" [ "$rc" -eq 2 ]
expect "an unknown runner is named" has "$T/bogus.out" "error: unknown runner 'bogus'"
expect "an unknown runner calls nothing" [ ! -s "$T/bogus.log" ]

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
