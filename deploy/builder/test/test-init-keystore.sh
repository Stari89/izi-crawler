#!/usr/bin/env bash
# Tests deploy/builder/init-keystore.sh with a stub docker (IZI_DOCKER) and the password piped on stdin.
# Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../init-keystore.sh"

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

PW="pw-SECRET-12345"
ROOT="$T/root"
KS="$ROOT/android/keystore"
LOG="$T/docker-log"
SEEN="$T/seen"

# The stub appends every call's argv (one per line, after a "== <subcommand>" header) to STUB_LOG.
# `image inspect` fails when STUB_NOIMAGE is set. For `run` it records whether IZI_KS_PASS reached it
# through the env, then writes a fake keystore.jks into the host dir mounted at /out, unless told to
# fail (STUB_FAIL) or to write nothing (STUB_NOJKS).
STUB="$T/docker"
cat >"$STUB" <<'EOF'
#!/usr/bin/env bash
{
  echo "== $1"
  printf '%s\n' "$@"
} >>"$STUB_LOG"
case "$1" in
  image) [ -n "${STUB_NOIMAGE:-}" ] && exit 1; exit 0 ;;
  build) exit 0 ;;
  run) ;;
  *) exit 3 ;;
esac
[ "${IZI_KS_PASS:-}" = "$STUB_PW" ] && echo "pass=env" >"$STUB_SEEN"
[ -n "${STUB_FAIL:-}" ] && exit 1
[ -n "${STUB_NOJKS:-}" ] && exit 0
prev=
for a in "$@"; do
  if [ "$prev" = -v ]; then
    case "$a" in *:/out) dir="${a%:/out}" ;; esac
  fi
  prev="$a"
done
[ -n "${dir:-}" ] || exit 4
printf 'fake-jks' >"$dir/keystore.jks"
EOF
chmod +x "$STUB"

reset() {
  rm -rf "$ROOT" "$LOG" "$SEEN"
  mkdir -p "$ROOT"
}

# init [VAR=value ...] -- [line ...]: runs init-keystore.sh with the lines on stdin; sets OUT (stdout+stderr), RC.
init() {
  local envs=()
  while [ "$1" != "--" ]; do
    envs+=("$1")
    shift
  done
  shift
  { [ $# -eq 0 ] || printf '%s\n' "$@"; } | env IZI_ROOT="$ROOT" IZI_DOCKER="$STUB" STUB_LOG="$LOG" STUB_SEEN="$SEEN" STUB_PW="$PW" \
    ${envs[@]+"${envs[@]}"} bash "$SCRIPT" >"$T/out" 2>&1
  RC=$?
  OUT="$(cat "$T/out")"
}

run_args() { sed -n '/^== run$/,/^== /p' "$LOG" 2>/dev/null | sed '1d;/^== /d'; }
has_arg_pair() { # <a> <b>: the run argv has <a> immediately followed by <b>
  run_args | awk -v a="$1" -v b="$2" 'prev == a && $0 == b { f = 1 } { prev = $0 } END { exit !f }'
}
no_files() { [ ! -e "$KS/keystore.jks" ] && [ ! -e "$KS/credentials.json" ] && [ -z "$(ls -A "$KS" 2>/dev/null)" ]; }
is_windows() { case "$(uname -s)" in MINGW* | MSYS*) return 0 ;; *) return 1 ;; esac; }

# 1. Success: files in place, credentials.json shape, modes, password only through the env.
reset
init -- "$PW" "$PW"
if [ "$RC" -eq 0 ] && [ "$(cat "$KS/keystore.jks" 2>/dev/null)" = fake-jks ]; then ok "success exits 0 with keystore.jks"; else fail "success rc=$RC out='$OUT'"; fi
want='{"android":{"keystore":{"keystorePath":"/keystore/keystore.jks","keystorePassword":"'"$PW"'","keyAlias":"izi-crawler","keyPassword":"'"$PW"'"}}}'
if [ "$(jq -c . "$KS/credentials.json" 2>/dev/null)" = "$want" ]; then ok "credentials.json has path, alias and passwords"; else fail "credentials: $(cat "$KS/credentials.json" 2>/dev/null)"; fi
if [ "$(cd "$KS" && find . -mindepth 1 | sort | tr '\n' ' ')" = "./credentials.json ./keystore.jks " ]; then ok "no temp files left"; else fail "dir: $(ls -A "$KS")"; fi
if ! is_windows; then
  modes="$(stat -c %a "$KS") $(stat -c %a "$KS/keystore.jks") $(stat -c %a "$KS/credentials.json")"
  if [ "$modes" = "700 600 600" ]; then ok "modes 700/600/600"; else fail "modes: $modes"; fi
fi
if ! grep -q "$PW" "$LOG" && [[ "$OUT" != *"$PW"* ]]; then ok "password not in argv or output"; else fail "password leaked"; fi
if grep -q '^pass=env$' "$SEEN" 2>/dev/null && has_arg_pair -e IZI_KS_PASS; then ok "password reaches docker by name"; else fail "env: $(run_args)"; fi
if has_arg_pair run --rm && has_arg_pair -alias izi-crawler && has_arg_pair -storetype PKCS12 && has_arg_pair -keyalg RSA &&
  has_arg_pair -keysize 2048 && has_arg_pair -validity 10000 && has_arg_pair -dname "CN=Izi Crawler" &&
  has_arg_pair -storepass:env IZI_KS_PASS && has_arg_pair -keypass:env IZI_KS_PASS && run_args | grep -qx -- -genkeypair &&
  run_args | grep -qx izi-crawler-builder:local; then ok "keytool arguments"; else fail "keytool: $(run_args)"; fi
if grep -q '^== image$' "$LOG" && ! grep -q '^== build$' "$LOG"; then ok "existing image not rebuilt"; else fail "image: $(cat "$LOG")"; fi
if [[ "$OUT" =~ backup ]]; then ok "backup reminder printed"; else fail "no reminder: '$OUT'"; fi

# 2. Image missing: built from the script's dir with the caller's UID/GID.
reset
init STUB_NOIMAGE=1 -- "$PW" "$PW"
build_args="$(sed -n '/^== build$/,/^== /p' "$LOG" | sed '1d;/^== /d')"
dir="$(cd "$HERE/.." && pwd)"
if [ "$RC" -eq 0 ] && grep -qx "UID=$(id -u)" <<<"$build_args" && grep -qx "GID=$(id -g)" <<<"$build_args" &&
  grep -qx izi-crawler-builder:local <<<"$build_args" && [ "$(tail -n 1 <<<"$build_args")" = "$dir" ]; then
  ok "missing image built with UID/GID from the script dir"
else fail "build rc=$RC args='$build_args'"; fi

# 3. Bad input: non-zero, no docker run, no files.
bad() { # <label> [line ...]
  local label="$1"
  shift
  reset
  init -- "$@"
  if [ "$RC" -ne 0 ] && ! grep -q '^== run$' "$LOG" 2>/dev/null && no_files; then ok "refused: $label"; else fail "$label: rc=$RC out='$OUT'"; fi
}
bad "mismatched passwords" "$PW" "${PW}x"
bad "short password" short short
bad "empty password" "" ""
bad "no input"

# 4. Existing keystore or credentials.json: exit 1, untouched, docker never runs.
for f in keystore.jks credentials.json; do
  reset
  mkdir -p "$KS"
  printf 'precious-%s' "$f" >"$KS/$f"
  before="$(cksum <"$KS/$f")"
  init -- "$PW" "$PW"
  if [ "$RC" -eq 1 ] && [ "$(cksum <"$KS/$f")" = "$before" ] && [ "$(ls -A "$KS")" = "$f" ] && [ ! -e "$LOG" ]; then
    ok "refused: existing $f, untouched"
  else fail "existing $f: rc=$RC out='$OUT' dir='$(ls -A "$KS")'"; fi
done

# 5. Container fails or writes no keystore: non-zero, nothing left behind.
for mode in STUB_FAIL STUB_NOJKS; do
  reset
  init "$mode=1" -- "$PW" "$PW"
  if [ "$RC" -ne 0 ] && no_files; then ok "$mode: non-zero, no files"; else fail "$mode: rc=$RC out='$OUT' dir='$(ls -A "$KS" 2>/dev/null)'"; fi
done

if [ "$FAILS" -eq 0 ]; then
  echo "all init-keystore tests passed"
else
  echo "$FAILS failure(s)"
  exit 1
fi
