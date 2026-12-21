#!/usr/bin/env bash
# Tests deploy/screenshots/clean-host.sh with a stub docker (IZI_DOCKER) and a temp IZI_ROOT. Works in Git Bash
# and on Linux; the link and file-mode cases run on Linux only, and need a non-root user to mean anything
# (run it in ubuntu:24.04 as a non-root user too).
# shellcheck disable=SC2015,SC2016 # `cond && ok || fail`: ok never fails; ${PLAYWRIGHT_IMAGE} is Dockerfile text
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../clean-host.sh"

T="$(mktemp -d)"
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
is_linux() { [ "$(uname -s)" = Linux ]; }

# The stub: `image ls` prints STUB_IMAGES; `ps` prints an id when the --filter ancestor=<ref> names a line of
# STUB_IN_USE; `image rm` removes nothing but exits 1 for a ref listed in STUB_RM_FAIL. Every call is logged
# to STUB_LOG, one call per line.
STUB="$T/docker"
cat >"$STUB" <<'STUB_EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_LOG"
case "$1 ${2:-}" in
  "image ls") cat "$STUB_IMAGES" ;;
  "image rm")
    if grep -qxF -- "$3" "$STUB_RM_FAIL"; then
      echo "Error response from daemon: something went wrong" >&2
      exit 1
    fi
    ;;
  "ps -a")
    for a in "$@"; do
      case "$a" in ancestor=*) grep -qxF -- "${a#ancestor=}" "$STUB_IN_USE" && echo 0123456789ab ;; esac
    done
    ;;
  *)
    echo "stub: unexpected docker $*" >&2
    exit 1
    ;;
esac
STUB_EOF
chmod +x "$STUB"

ROOT="$T/root"
CACHE="$ROOT/screenshots/cache/npm"
SITE="$ROOT/www/screenshots"
DOCKERFILE="$T/Dockerfile"
export IZI_DOCKER="$STUB" IZI_ROOT="$ROOT" IZI_NOW="2027-02-01T10:00:00Z" IZI_SCREENSHOTS_DOCKERFILE="$DOCKERFILE"
export STUB_LOG="$T/docker.log" STUB_IMAGES="$T/images" STUB_IN_USE="$T/in-use" STUB_RM_FAIL="$T/rm-fail"

TAB=$'\t'
images() { printf '%s\n' "$@" >"$STUB_IMAGES"; }
setup() { # a fresh root, cache, site, Dockerfile and image list
  chmod -R u+rwX "$ROOT" 2>/dev/null
  rm -rf "$ROOT" "$STUB_LOG"
  : >"$STUB_IN_USE"
  : >"$STUB_RM_FAIL"
  mkdir -p "$CACHE/_cacache/content" "$SITE"
  printf '# a comment\nARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1.66.1-noble\nFROM ${PLAYWRIGHT_IMAGE}\n' >"$DOCKERFILE"
  images "izi-crawler-screenshots${TAB}local${TAB}<none>"
  echo '[]' >"$SITE/index.json"
}
run() {
  "$SCRIPT" >"$T/out" 2>&1
  RC=$?
}
old() { touch -a -m -d '40 days ago' "$@"; }
logged() { grep -qxF -- "$1" "$STUB_LOG" 2>/dev/null; }

# 1. Pages: the publish retention, applied without a new page.
setup
jq -n '[{ref: "new", name: "new", sha: "x", publishedAt: "2027-01-31T10:00:00Z"},
        {ref: "old", name: "old", sha: "x", publishedAt: "2026-12-01T10:00:00Z"}]' >"$SITE/index.json"
run
[ "$RC" -eq 0 ] && ok "exit 0 when all is well" || fail "exit $RC: $(cat "$T/out")"
[ "$(jq -r 'map(.name) | join(",")' "$SITE/index.json")" = new ] && ok "pages older than 30 days are pruned" ||
  fail "pages not pruned: $(cat "$SITE/index.json")"

# 2. The npm cache: old files go, recent ones stay, empty folders go.
setup
echo a >"$CACHE/_cacache/content/old"
echo b >"$CACHE/_cacache/content/new"
echo c >"$CACHE/_cacache/read-lately"
mkdir -p "$CACHE/_cacache/empty/deeper"
old "$CACHE/_cacache/content/old" "$CACHE/_cacache/read-lately"
touch -a "$CACHE/_cacache/read-lately"
run
[ "$RC" -eq 0 ] && ok "cache: exit 0" || fail "cache: exit $RC: $(cat "$T/out")"
# On Windows something (a virus scanner) reads new files and resets their access time, so only Linux can tell.
if is_linux; then
  [ ! -e "$CACHE/_cacache/content/old" ] && ok "a file neither read nor changed for 40 days is deleted" || fail "the old file is still there"
else
  echo "skip: deleting an old file needs Linux access times"
fi
[ -f "$CACHE/_cacache/content/new" ] && ok "a recent file stays" || fail "the recent file is gone"
[ -f "$CACHE/_cacache/read-lately" ] && ok "a file read lately stays" || fail "the file read lately is gone"
[ ! -e "$CACHE/_cacache/empty" ] && ok "empty folders are removed" || fail "the empty folders are still there"
[ -d "$CACHE" ] && ok "the cache folder itself stays" || fail "the cache folder is gone"

# Over the size cap: emptied whole.
setup
head -c 300000 /dev/zero >"$CACHE/_cacache/content/big"
IZI_NPM_CACHE_MAX_KB=100 "$SCRIPT" >"$T/out" 2>&1
RC=$?
[ "$RC" -eq 0 ] && [ ! -e "$CACHE/_cacache" ] && ok "a cache over the cap is emptied" || fail "over the cap: exit $RC, $(ls -A "$CACHE" 2>&1)"
grep -q 'over' "$T/out" && ok "says why it emptied the cache" || fail "no reason given: $(cat "$T/out")"
setup
head -c 30000 /dev/zero >"$CACHE/_cacache/content/small"
IZI_NPM_CACHE_MAX_KB=100 "$SCRIPT" >"$T/out" 2>&1
[ -f "$CACHE/_cacache/content/small" ] && ok "a cache under the cap is kept" || fail "under the cap: emptied"

# No cache at all: nothing to do.
setup
rm -rf "${ROOT:?}/screenshots"
run
[ "$RC" -eq 0 ] && [ ! -e "$ROOT/screenshots" ] && ok "no cache: exit 0, nothing created" || fail "no cache: exit $RC"

if is_linux; then
  # What branch code could leave: folders 000 and 555, links pointing outside. Nothing outside may change.
  OUTSIDE="$T/outside"
  setup
  mkdir -p "$OUTSIDE/dir"
  echo secret >"$OUTSIDE/file"
  echo inner >"$OUTSIDE/dir/inner"
  old "$OUTSIDE/file" "$OUTSIDE/dir/inner"
  mkdir -p "$CACHE/locked/deep" "$CACHE/ro"
  echo x >"$CACHE/locked/deep/f"
  echo y >"$CACHE/ro/g"
  old "$CACHE/locked/deep/f" "$CACHE/ro/g"
  ln -s "$OUTSIDE/file" "$CACHE/link-to-file"
  ln -s "$OUTSIDE/dir" "$CACHE/ro/link-to-dir"
  ln -s / "$CACHE/link-to-root"
  # Links go whatever their age: a link's access time changes whenever anything resolves it, so age cannot
  # be trusted for them. One of them is new.
  touch -h -a -m -d '40 days ago' "$CACHE/link-to-file" "$CACHE/ro/link-to-dir"
  chmod 000 "$CACHE/locked/deep" "$CACHE/locked"
  chmod 555 "$CACHE/ro"
  run
  [ "$RC" -eq 0 ] && ok "hostile cache: exit 0" || fail "hostile cache: exit $RC: $(cat "$T/out")"
  [ ! -e "$CACHE/locked" ] && [ ! -e "$CACHE/ro/g" ] && ok "old files in 000 and 555 folders are deleted" ||
    fail "the locked files are still there: $(find "$CACHE" 2>&1)"
  [ ! -L "$CACHE/link-to-file" ] && [ ! -L "$CACHE/ro/link-to-dir" ] && [ ! -L "$CACHE/link-to-root" ] &&
    ok "links are removed, old or new" || fail "links are still there: $(find "$CACHE" -type l 2>&1)"
  [ "$(cat "$OUTSIDE/file")" = secret ] && [ "$(cat "$OUTSIDE/dir/inner")" = inner ] &&
    ok "what the links pointed at is untouched" || fail "something outside the cache changed"

  # Over the cap with a link inside: the cache goes, the link's target stays.
  setup
  echo secret >"$OUTSIDE/file"
  ln -s "$OUTSIDE/file" "$CACHE/link"
  head -c 300000 /dev/zero >"$CACHE/big"
  chmod 000 "$CACHE/_cacache"
  IZI_NPM_CACHE_MAX_KB=100 "$SCRIPT" >"$T/out" 2>&1
  RC=$?
  [ "$RC" -eq 0 ] && [ ! -e "$CACHE" ] && [ "$(cat "$OUTSIDE/file")" = secret ] &&
    ok "emptying a cache with a 000 folder and a link inside leaves the target" || fail "emptying: exit $RC, $(cat "$T/out")"

  # The cache path itself is a link: not touched, the other parts still run, exit 1.
  setup
  rm -rf "$CACHE"
  mkdir -p "$OUTSIDE/target"
  echo keep >"$OUTSIDE/target/f"
  old "$OUTSIDE/target/f"
  chmod 500 "$OUTSIDE/target"
  ln -s "$OUTSIDE/target" "$CACHE"
  images "izi-crawler-screenshots${TAB}old${TAB}<none>"
  run
  target_mode="$(stat -c %a "$OUTSIDE/target")"
  chmod 700 "$OUTSIDE/target"
  [ "$RC" -eq 1 ] && ok "a cache that is a link: exit 1" || fail "cache link: exit $RC"
  [ -f "$OUTSIDE/target/f" ] && [ "$target_mode" = 500 ] && ok "the link's target is untouched" ||
    fail "the link's target changed"
  grep -q 'npm cache' "$T/out" && ok "the failure names the npm cache" || fail "no npm cache failure line: $(cat "$T/out")"
  logged "image rm izi-crawler-screenshots:old" && ok "the image part still ran" || fail "the image part did not run"
else
  echo "skip: link and file-mode cases need Linux"
fi

# 3. Images: only the screenshots image and the Playwright base, never the ones in use or the current ones.
setup
images \
  "izi-crawler-screenshots${TAB}local${TAB}<none>" \
  "izi-crawler-screenshots${TAB}old${TAB}<none>" \
  "mcr.microsoft.com/playwright${TAB}v1.66.1-noble${TAB}sha256:aaaa" \
  "mcr.microsoft.com/playwright${TAB}v1.60.0-noble${TAB}sha256:bbbb" \
  "mcr.microsoft.com/playwright${TAB}<none>${TAB}sha256:cccc" \
  "mcr.microsoft.com/playwright${TAB}v1.50.0-noble${TAB}sha256:dddd" \
  "mcr.microsoft.com/playwright-extra${TAB}v1${TAB}<none>" \
  "ghcr.io/stari89/izi-crawler-api${TAB}main${TAB}<none>" \
  "postgres${TAB}17${TAB}<none>" \
  "<none>${TAB}<none>${TAB}<none>"
echo mcr.microsoft.com/playwright:v1.50.0-noble >"$STUB_IN_USE"
run
[ "$RC" -eq 0 ] && ok "images: exit 0" || fail "images: exit $RC: $(cat "$T/out")"
removed="$(grep '^image rm ' "$STUB_LOG" | sort | tr '\n' '|')"
want="image rm izi-crawler-screenshots:old|image rm mcr.microsoft.com/playwright:v1.60.0-noble|image rm mcr.microsoft.com/playwright@sha256:cccc|"
[ "$removed" = "$want" ] && ok "removes exactly the old screenshots tag and the unused Playwright images" ||
  fail "removed: $removed"
grep -q 'v1.50.0-noble.*in use' "$T/out" && ok "an image a container uses is kept, and said so" || fail "no in-use line: $(cat "$T/out")"
if grep -qE -- '(^| )(-f|--force|prune|system)( |$)' "$STUB_LOG"; then fail "a forced removal or a prune: $(cat "$STUB_LOG")"; else ok "never forces and never prunes"; fi

# A removal that fails: the rest still go, exit 1, named.
setup
images \
  "mcr.microsoft.com/playwright${TAB}v1.60.0-noble${TAB}<none>" \
  "mcr.microsoft.com/playwright${TAB}v1.61.0-noble${TAB}<none>"
echo mcr.microsoft.com/playwright:v1.60.0-noble >"$STUB_RM_FAIL"
run
[ "$RC" -eq 1 ] && logged "image rm mcr.microsoft.com/playwright:v1.61.0-noble" && grep -q 'v1.60.0-noble' "$T/out" &&
  ok "a failed removal: the others still go, exit 1, named" || fail "failed removal: exit $RC, $(cat "$T/out")"

# The Dockerfile's base cannot be read: no image is removed, exit 1.
for bad in 'ARG PLAYWRIGHT_IMAGE=' 'ARG PLAYWRIGHT_IMAGE=evil.example/playwright:v1' 'ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1 x'; do
  setup
  printf '%s\nFROM ${PLAYWRIGHT_IMAGE}\n' "$bad" >"$DOCKERFILE"
  images "mcr.microsoft.com/playwright${TAB}v1.60.0-noble${TAB}<none>" "izi-crawler-screenshots${TAB}old${TAB}<none>"
  run
  if [ "$RC" -eq 1 ] && ! grep -q '^image rm' "$STUB_LOG" 2>/dev/null; then ok "an unreadable base ('$bad'): nothing removed, exit 1"; else fail "base '$bad': exit $RC, $(cat "$STUB_LOG" 2>/dev/null)"; fi
done
setup
printf 'ARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v1\nARG PLAYWRIGHT_IMAGE=mcr.microsoft.com/playwright:v2\n' >"$DOCKERFILE"
run
[ "$RC" -eq 1 ] && ok "two base lines: exit 1" || fail "two base lines: exit $RC"

# 3. Images, the Android image: only :local stays, ubuntu (the SDK stage's base) is never touched.
setup
images \
  "izi-crawler-screenshots-android${TAB}local${TAB}<none>" \
  "izi-crawler-screenshots-android${TAB}old${TAB}<none>"
run
[ "$RC" -eq 0 ] && logged "image rm izi-crawler-screenshots-android:old" && ! logged "image rm izi-crawler-screenshots-android:local" &&
  ok "the Android image keeps only :local" || fail "android image: exit $RC, $(cat "$STUB_LOG" 2>/dev/null)"
setup
images \
  "izi-crawler-screenshots-android${TAB}local${TAB}<none>" \
  "izi-crawler-screenshots-android${TAB}old${TAB}<none>"
echo izi-crawler-screenshots-android:old >"$STUB_IN_USE"
run
[ "$RC" -eq 0 ] && ! logged "image rm izi-crawler-screenshots-android:old" && grep -q 'izi-crawler-screenshots-android:old kept' "$T/out" &&
  ok "an Android image in use is kept, and said so" || fail "android in use: exit $RC, $(cat "$T/out")"
setup
images "ubuntu${TAB}24.04${TAB}<none>" "ubuntu${TAB}<none>${TAB}sha256:eeee"
run
if [ "$RC" -eq 0 ] && ! grep -q '^image rm' "$STUB_LOG" 2>/dev/null; then ok "ubuntu is never removed"; else fail "ubuntu: exit $RC, $(cat "$STUB_LOG" 2>/dev/null)"; fi

# 4. The Expo Go cache: the two clients used last stay.
EXPO="$ROOT/screenshots/cache/expo-go"
setup
mkdir -p "$EXPO"
for f in Expo-Go-57.0.3.apk Expo-Go-58.0.5.apk Expo-Go-58.0.7.apk Expo-Go-58.0.7.apk.part notes.txt; do echo x >"$EXPO/$f"; done
touch -m -d '40 days ago' "$EXPO/Expo-Go-57.0.3.apk"
touch -m -d '10 days ago' "$EXPO/Expo-Go-58.0.5.apk"
touch -m -d '2 hours ago' "$EXPO/Expo-Go-58.0.7.apk.part"
echo x >"$EXPO/Expo-Go-58.0.8.apk.99.abcdef01.part" # a running fetch: fresh
run
[ "$RC" -eq 0 ] && ok "expo go cache: exit 0" || fail "expo go cache: exit $RC: $(cat "$T/out")"
got="$(find "$EXPO" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | tr '\n' '|')"
[ "$got" = "Expo-Go-58.0.5.apk|Expo-Go-58.0.7.apk|Expo-Go-58.0.8.apk.99.abcdef01.part|notes.txt|" ] &&
  ok "the Expo Go cache keeps the two newest clients, drops old leftovers, keeps a fresh .part and other files" ||
  fail "expo go cache holds: $got"
grep -q 'expo go cache: kept 2' "$T/out" && ok "says how many clients were kept" || fail "no expo go summary: $(cat "$T/out")"

# Nothing below the cache's own entries is read or changed.
setup
mkdir -p "$EXPO/sub"
for f in Expo-Go-1.0.0.apk Expo-Go-1.0.1.apk Expo-Go-1.0.2.apk; do echo x >"$EXPO/sub/$f"; done
echo x >"$EXPO/sub/a.part"
touch -m -d '2 hours ago' "$EXPO/sub/a.part"
run
[ "$RC" -eq 0 ] && [ -f "$EXPO/sub/Expo-Go-1.0.0.apk" ] && [ -f "$EXPO/sub/a.part" ] && ok "folders inside the Expo Go cache are left alone" ||
  fail "a nested file changed: $(find "$EXPO" 2>&1)"
setup
mkdir -p "$EXPO"
for f in Expo-Go-1.0.0.apk Expo-Go-1.0.1.apk Expo-Go-1.0.2.apk Expo-Go-latest.apk Expo-Go-1.0.0.apk.bak; do echo x >"$EXPO/$f"; done
touch -m -d '3 days ago' "$EXPO/Expo-Go-1.0.0.apk" "$EXPO/Expo-Go-latest.apk" "$EXPO/Expo-Go-1.0.0.apk.bak"
touch -m -d '2 days ago' "$EXPO/Expo-Go-1.0.1.apk"
run
[ "$RC" -eq 0 ] && [ ! -e "$EXPO/Expo-Go-1.0.0.apk" ] && [ -f "$EXPO/Expo-Go-1.0.1.apk" ] && [ -f "$EXPO/Expo-Go-1.0.2.apk" ] &&
  [ -f "$EXPO/Expo-Go-latest.apk" ] && [ -f "$EXPO/Expo-Go-1.0.0.apk.bak" ] && ok "only strictly named clients count" ||
  fail "strict names: exit $RC, $(ls -A "$EXPO")"

setup
rm -rf "${ROOT:?}/screenshots"
run
[ "$RC" -eq 0 ] && grep -q 'expo go cache: none' "$T/out" && ok "no Expo Go cache is fine" || fail "no expo go cache: exit $RC: $(cat "$T/out")"

# Name order is not time order; counts at and under the keep limit; odd names; a path that is a file.
setup
mkdir -p "$EXPO"
for f in Expo-Go-58.0.10.apk Expo-Go-58.0.9.apk Expo-Go-58.0.8.apk; do echo x >"$EXPO/$f"; done
touch -m -d '3 days ago' "$EXPO/Expo-Go-58.0.10.apk"
touch -m -d '1 day ago' "$EXPO/Expo-Go-58.0.8.apk"
run
got="$(find "$EXPO" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort | tr '\n' '|')"
[ "$RC" -eq 0 ] && [ "$got" = "Expo-Go-58.0.8.apk|Expo-Go-58.0.9.apk|" ] && ok "the newest by time stays, not by version name" ||
  fail "time order: exit $RC, $got"
for n in 0 1 2; do
  setup
  mkdir -p "$EXPO"
  for ((i = 1; i <= n; i++)); do echo x >"$EXPO/Expo-Go-1.0.$i.apk"; touch -m -d "$((i * 40)) days ago" "$EXPO/Expo-Go-1.0.$i.apk"; done
  run
  [ "$RC" -eq 0 ] && [ "$(find "$EXPO" -mindepth 1 | wc -l)" -eq "$n" ] && grep -q "expo go cache: kept $n, removed 0" "$T/out" &&
    ok "$n client(s): none removed, no error, kept $n" || fail "$n clients: exit $RC, $(cat "$T/out")"
done
setup
mkdir -p "$EXPO"
for f in '-rf.apk' 'Expo-Go-1.0.0.apk.old' 'Expo-Go-a b*.apk' 'Expo-Go-1.0.apk' 'expo-go-1.0.0.apk' ' Expo-Go-1.0.0.apk'; do echo x >"$EXPO/$f"; touch -m -d '90 days ago' "$EXPO/$f"; done
echo x >"$EXPO/Expo-Go-1.0.1.apk"
run
[ "$RC" -eq 0 ] && [ "$(find "$EXPO" -mindepth 1 | wc -l)" -eq 7 ] && ok "odd names are left alone, no error" ||
  fail "odd names: exit $RC, $(find "$EXPO"), $(cat "$T/out")"
setup
rm -rf "$EXPO"
echo x >"$EXPO"
run
[ "$RC" -eq 1 ] && [ -f "$EXPO" ] && grep -q 'expo go cache:.*not a folder' "$T/out" && logged "image ls --digests --format {{.Repository}}{{\"\t\"}}{{.Tag}}{{\"\t\"}}{{.Digest}}" &&
  ok "a cache path that is a file: exit 1, untouched, the other parts ran" || fail "cache is a file: exit $RC, $(cat "$T/out")"
rm -f "$EXPO"

if is_linux; then
  setup
  mkdir -p "$OUTSIDE/clients"
  for f in Expo-Go-1.0.0.apk Expo-Go-1.0.1.apk Expo-Go-1.0.2.apk; do echo x >"$OUTSIDE/clients/$f"; done
  rm -rf "$EXPO"
  ln -s "$OUTSIDE/clients" "$EXPO"
  jq -n '[{ref: "old", name: "old", sha: "x", publishedAt: "2026-12-01T10:00:00Z"}]' >"$SITE/index.json"
  run
  [ "$RC" -eq 1 ] && grep -q 'expo go cache:.*is a link' "$T/out" && [ "$(find "$OUTSIDE/clients" -mindepth 1 | wc -l)" -eq 3 ] &&
    [ "$(jq -r 'length' "$SITE/index.json")" -eq 0 ] && ok "a linked Expo Go cache is not touched, and the other parts still run" ||
    fail "linked expo go cache: exit $RC, $(cat "$T/out")"
  rm -f "$EXPO"

  setup
  mkdir -p "$EXPO"
  echo precious >"$OUTSIDE/apk-target"
  ln -s "$OUTSIDE/apk-target" "$EXPO/Expo-Go-1.0.0.apk"
  echo x >"$EXPO/Expo-Go-1.0.1.apk"
  run
  [ "$RC" -eq 0 ] && [ ! -e "$EXPO/Expo-Go-1.0.0.apk" ] && [ ! -L "$EXPO/Expo-Go-1.0.0.apk" ] && [ "$(cat "$OUTSIDE/apk-target")" = precious ] &&
    [ -f "$EXPO/Expo-Go-1.0.1.apk" ] && ok "a link named like a client is removed, not followed" || fail "client link: exit $RC, $(ls -lA "$EXPO")"

  # A name with a newline in it matches the glob but is not a client: it is left alone, and the real
  # Expo-Go-1.0.0.apk is judged on its own (it is the oldest of three, so it goes).
  setup
  mkdir -p "$EXPO"
  for f in Expo-Go-1.0.0.apk Expo-Go-1.0.1.apk Expo-Go-1.0.2.apk $'Expo-Go-1.0.1.apk\nx.apk'; do echo x >"$EXPO/$f"; done
  touch -m -d '3 days ago' "$EXPO/Expo-Go-1.0.0.apk"
  touch -m -d '2 days ago' "$EXPO/Expo-Go-1.0.1.apk"
  touch -m -d '1 hour ago' "$EXPO/Expo-Go-1.0.2.apk"
  touch -m -d '9 days ago' "$EXPO/"$'Expo-Go-1.0.0.apk\nx.apk'
  run
  [ "$RC" -eq 0 ] && [ -f "$EXPO/Expo-Go-1.0.1.apk" ] && [ -f "$EXPO/Expo-Go-1.0.2.apk" ] && [ ! -e "$EXPO/Expo-Go-1.0.0.apk" ] &&
    [ -e "$EXPO/"$'Expo-Go-1.0.1.apk\nx.apk' ] && ok "a name with a newline is judged whole and left alone" || fail "newline name: exit $RC, $(find "$EXPO" -printf '%f|')"
  setup
  mkdir -p "$EXPO"
  echo x >"$EXPO/Expo-Go-1.0.0.apk"
  echo y >"$EXPO/"$'Expo-Go-1.0.0.apk\nx.apk'
  touch -m -d '9 days ago' "$EXPO/"$'Expo-Go-1.0.0.apk\nx.apk'
  run
  [ "$RC" -eq 0 ] && [ -f "$EXPO/Expo-Go-1.0.0.apk" ] && [ -e "$EXPO/"$'Expo-Go-1.0.0.apk\nx.apk' ] &&
    ok "the real client is not removed in place of a newline name" || fail "newline twin: exit $RC, $(find "$EXPO" -printf '%f|')"
fi

# Arguments are refused.
"$SCRIPT" extra >"$T/out" 2>&1
RC=$?
[ "$RC" -eq 2 ] && ok "an argument: exit 2" || fail "an argument: exit $RC"

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
