#!/usr/bin/env bash
# Tests deploy/screenshots/publish-page.sh against a temp IZI_ROOT with fake page folders. Works in Git Bash
# and on Linux (the symlink and mode assertions are skipped on Git Bash).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../publish-page.sh"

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

is_mingw() { case "$(uname -s)" in MINGW* | MSYS*) return 0 ;; *) return 1 ;; esac; }
mode_of() { stat -c %a "$1"; }

ROOT="$T/root"
S="$ROOT/www/screenshots"
INDEX="$S/index.json"
SHA="0123456789abcdef0123456789abcdef01234567"
NOW0="2026-12-21T10:00:00Z"
mkdir -p "$ROOT"

# mkpage <marker> [shots]: a fake page folder from build-page.mjs, 2 screens x 2 passes, <shots> shots
# (default 3, so one is missing). Prints its path.
mkpage() {
  local dir
  dir="$(mktemp -d "$T/page.XXXXXX")"
  mkdir -p "$dir/shots" "$dir/previews"
  echo '<!doctype html>' >"$dir/index.html"
  echo "$1" >"$dir/marker.txt"
  jq -n --argjson shots "${2:-3}" '
    { meta: {}, screens: [{index: 0}, {index: 1}], passes: [{id: "p1"}, {id: "p2"}],
      shots: ({ p1: { "0": {file: "a.png"}, "1": {file: "b.png"} },
                p2: { "0": {file: "c.png"}, "1": {missing: "timed out"} } }
              | if $shots == 4 then .p2["1"] = {file: "d.png"} else . end) }' >"$dir/run.json"
  echo x >"$dir/shots/a.png"
  echo "$dir"
}

# publish <ref> <sha> <run-url> <page> [now]: sets OUT, ERR, RC.
publish() {
  OUT="$(IZI_ROOT="$ROOT" IZI_NOW="${5:-$NOW0}" bash "$SCRIPT" "$4" "$1" "$2" "$3" 2>"$T/err")"
  RC=$?
  ERR="$(cat "$T/err")"
}
# pub <ref> [marker] [now]: a normal publish with a fresh fake page.
pub() { publish "$1" "$SHA" "https://example.invalid/run/1" "$(mkpage "${2:-m}")" "${3:-$NOW0}"; }

snapshot() { (cd "$ROOT" 2>/dev/null && find . | sort | xargs -r cksum 2>/dev/null; cd "$ROOT" 2>/dev/null && find . -type l -exec readlink {} \;); }
idx() { jq -r "$1" "$INDEX"; }
runs() { find "$S/.runs" -mindepth 1 -maxdepth 1 2>/dev/null | wc -l | tr -d ' '; }

# 1. First publish.
pub feature/add-chat first
if [ "$RC" -eq 0 ] && [ "$OUT" = "screenshots/feature-add-chat/" ]; then ok "first publish prints the page path"; else fail "first publish rc=$RC out='$OUT' err='$ERR'"; fi
if [ -f "$S/feature-add-chat/run.json" ] && [ "$(cat "$S/feature-add-chat/marker.txt")" = first ] && [ -f "$S/index.html" ]; then ok "page reachable through the folder name; index.html exists"; else fail "page not reachable"; fi
if cmp -s "$S/index.html" "$HERE/../page/branches.html"; then ok "index.html is branches.html"; else fail "index.html differs from branches.html"; fi
if [ "$(idx length)" = 1 ] &&
  [ "$(idx '.[0] | [.ref, .name, .sha, .publishedAt, .runUrl, .screens, .passes, .shots, .missing] | @tsv')" = "$(printf 'feature/add-chat\tfeature-add-chat\t%s\t%s\thttps://example.invalid/run/1\t2\t2\t3\t1' "$SHA" "$NOW0")" ] &&
  [ "$(idx '.[0] | [.screens, .passes, .shots, .missing] | map(type) | unique | join(",")')" = number ]; then ok "index entry and counts"; else fail "index: $(cat "$INDEX")"; fi
if is_mingw; then
  ok "symlink and mode assertions skipped (MINGW)"
else
  if [ -L "$S/feature-add-chat" ] && [[ "$(readlink "$S/feature-add-chat")" == .runs/feature-add-chat-* ]]; then ok "folder name is a symlink into .runs"; else fail "not a symlink: $(ls -l "$S")"; fi
  if [ "$(mode_of "$S/.runs"/*)" = 755 ] && [ "$(mode_of "$S/feature-add-chat/run.json")" = 644 ] && [ "$(mode_of "$S/feature-add-chat/shots")" = 755 ] && [ "$(mode_of "$INDEX")" = 644 ] && [ "$(mode_of "$S/index.html")" = 644 ]; then ok "modes 644/755"; else fail "modes"; fi
fi

# Git Bash has no real symlinks (ln -s copies the folder), so everything that replaces or sweeps a link runs
# on Linux only. The first publishes, the names and the refusals run everywhere.
# 2. Second publish of the same ref replaces the content.
if is_mingw; then
  ok "re-publish, retention and sweep assertions skipped (MINGW)"
else
pub feature/add-chat second
if [ "$RC" -eq 0 ] && [ "$(cat "$S/feature-add-chat/marker.txt")" = second ] && [ "$(runs)" = 1 ] && [ "$(idx length)" = 1 ]; then ok "re-publish replaces; one run folder; one entry"; else fail "re-publish rc=$RC runs=$(runs) err='$ERR'"; fi
fi

# 3. Slugs.
pub v0.2.0
if [ "$OUT" = "screenshots/v0.2.0/" ]; then ok "v0.2.0"; else fail "v0.2.0 -> '$OUT' $ERR"; fi
pub 'fix_#12'
if [ "$OUT" = "screenshots/fix_-12/" ] && [ -f "$S/fix_-12/run.json" ]; then ok "fix_#12"; else fail "fix_#12 -> '$OUT' $ERR"; fi
pub Feature/X
if [ "$OUT" = "screenshots/feature-x/" ]; then ok "Feature/X"; else fail "Feature/X -> '$OUT' $ERR"; fi
pub feature-x
suffix="$(printf '%s' feature-x | sha1sum | cut -c1-6)"
if [ "$OUT" = "screenshots/feature-x-$suffix/" ] && [ -f "$S/feature-x-$suffix/run.json" ] && [ -f "$S/feature-x/run.json" ]; then ok "name collision gets a 6-hex suffix"; else fail "collision -> '$OUT' $ERR"; fi
if ! is_mingw; then
pub feature-x
if [ "$OUT" = "screenshots/feature-x-$suffix/" ] && [ "$(jq '[.[] | select(.ref == "feature-x")] | length' "$INDEX")" = 1 ]; then ok "the suffixed name is stable on re-publish"; else fail "suffix not stable '$OUT'"; fi
fi

# 4. Folder names stay one safe segment, whatever the ref (valid_ref_name lets '.' components through).
for ref in a/./b a/.x a/.hidden x/index.json index.json index.html 'a b' a/b/c/d; do
  pub "$ref"
  name="${OUT#screenshots/}"
  name="${name%/}"
  if [ "$RC" -eq 0 ] && [[ "$name" =~ ^[a-z0-9_][a-z0-9._-]*$ ]] && [[ "$name" != */* ]] &&
    [ "$name" != index.json ] && [ "$name" != index.html ] && [ "$name" != .runs ] && [ -f "$S/$name/run.json" ]; then
    ok "ref '$ref' -> '$name'"
  elif [ "$RC" -eq 2 ]; then
    ok "ref '$ref' refused"
  else fail "ref '$ref' -> '$name' rc=$RC $ERR"; fi
done
pub index.json
if [ "$OUT" != "screenshots/index.json/" ] && [ -f "$S/index.html" ] && jq -e 'type == "array"' "$INDEX" >/dev/null; then ok "reserved name 'index.json' does not clobber the site's own files"; else fail "reserved name: '$OUT'"; fi
pub aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
if [ "${#OUT}" -lt 110 ] && [ "$(basename "$OUT" | wc -c)" -le 82 ]; then ok "long ref cut to 80"; else fail "long ref '$OUT'"; fi

if ! is_mingw; then
# 5. Retention by age: 31 days on, publishing another ref removes the old entries, links and run folders.
ROOT="$T/root-age"
mkdir -p "$ROOT"
S="$ROOT/www/screenshots"
INDEX="$S/index.json"
pub old/one
old_run="$(find "$S/.runs" -mindepth 1 -maxdepth 1)"
later="$(date -u -d "$NOW0 + 31 days" +%Y-%m-%dT%H:%M:%SZ)"
pub new/one m "$later"
if [ "$RC" -eq 0 ] && [ "$(idx length)" = 1 ] && [ "$(idx '.[0].name')" = new-one ] && [ ! -e "$S/old-one" ] && [ ! -L "$S/old-one" ] && [ ! -e "$old_run" ] && [ "$(runs)" = 1 ]; then ok "entries older than 30 days are removed with link and folder"; else fail "age retention rc=$RC $(cat "$INDEX") err=$ERR"; fi

# 6. Retention by count: 21 refs keep 20, the oldest is gone.
ROOT="$T/root-count"
mkdir -p "$ROOT"
S="$ROOT/www/screenshots"
INDEX="$S/index.json"
for i in $(seq -w 1 21); do
  pub "branch/n$i" m "2026-12-21T10:00:${i}Z"
done
if [ "$(idx length)" = 20 ] && [ "$(idx '.[0].name')" = branch-n21 ] && [ "$(idx '.[-1].name')" = branch-n02 ] &&
  [ ! -e "$S/branch-n01" ] && [ ! -L "$S/branch-n01" ] && [ "$(runs)" = 20 ]; then ok "21 publishes keep the newest 20 and remove the oldest's files"; else fail "count retention: $(idx 'map(.name) | join(" ")') runs=$(runs)"; fi

# 7. A corrupt index.json starts over and deletes no existing page that run.
ROOT="$T/root-corrupt"
mkdir -p "$ROOT"
S="$ROOT/www/screenshots"
INDEX="$S/index.json"
pub keep/me
echo '{not json' >"$INDEX"
pub other/ref
if [ "$RC" -eq 0 ] && [ "$(idx length)" = 1 ] && [ "$(idx '.[0].name')" = other-ref ] && [ -f "$S/keep-me/run.json" ] && [ "$(runs)" = 2 ]; then ok "corrupt index.json is started over; existing page kept"; else fail "corrupt rc=$RC err=$ERR runs=$(runs)"; fi
rm -f "$INDEX"
pub third/ref
if [ "$RC" -eq 0 ] && [ -f "$S/keep-me/run.json" ] && [ -f "$S/other-ref/run.json" ]; then ok "a missing index.json deletes nothing either"; else fail "missing index rc=$RC"; fi
pub fourth/ref
if [ "$RC" -eq 0 ] && [ "$(runs)" = 2 ] && [ ! -e "$S/keep-me" ] && [ ! -L "$S/keep-me" ] && [ -f "$S/third-ref/run.json" ] && [ -f "$S/fourth-ref/run.json" ]; then ok "the next normal run sweeps the unlisted folders and links"; else fail "sweep: runs=$(runs) $(ls -A "$S")"; fi

# 7b. Prune only (the weekly cleanup): the same retention and sweep, with no new page.
# prune [now]: sets OUT, ERR, RC.
prune() {
  OUT="$(IZI_ROOT="$ROOT" IZI_NOW="${1:-$NOW0}" bash "$SCRIPT" --prune 2>"$T/err")"
  RC=$?
  ERR="$(cat "$T/err")"
}
ROOT="$T/root-prune"
mkdir -p "$ROOT"
S="$ROOT/www/screenshots"
INDEX="$S/index.json"
prune
if [ "$RC" -eq 0 ] && [ -z "$OUT" ] && [ ! -e "$S" ]; then ok "prune with nothing published does nothing"; else fail "prune of nothing rc=$RC out='$OUT' err='$ERR'"; fi
for i in $(seq -w 1 21); do
  pub "keep/n$i" m "2026-12-01T10:00:${i}Z"
done
pub young/one m "2026-12-20T10:00:00Z"
# Publishing keeps 20 itself; put the oldest back by hand, as an older version of this script might have left it.
jq -c '. + [{ref: "keep/n00", name: "keep-n00", sha: "x", publishedAt: "2026-12-01T10:00:00Z"}]' "$INDEX" >"$T/list" && mv "$T/list" "$INDEX"
mkdir -p "$S/.runs/keep-n00-20261201T100000Z"
ln -s .runs/keep-n00-20261201T100000Z "$S/keep-n00"
prune "2026-12-21T10:00:00Z"
if [ "$RC" -eq 0 ] && [ -z "$OUT" ] && [ "$(idx length)" = 20 ] && [ "$(idx '.[0].name')" = young-one ] &&
  [ -e "$S/keep-n21" ] && [ ! -L "$S/keep-n00" ] && [ ! -e "$S/.runs/keep-n00-20261201T100000Z" ] && [ "$(runs)" = 20 ]; then ok "prune keeps the newest 20"; else fail "prune by count rc=$RC $(idx 'map(.name) | join(" ")') runs=$(runs) err=$ERR"; fi
mkdir -p "$S/.runs/leftover-20261201T000000Z"
prune "2027-01-01T10:00:00Z"
if [ "$RC" -eq 0 ] && [ "$(idx length)" = 1 ] && [ "$(idx '.[0].name')" = young-one ] && [ ! -L "$S/keep-n21" ] &&
  [ ! -e "$S/.runs/leftover-20261201T000000Z" ] && [ "$(runs)" = 1 ] &&
  [ -f "$S/young-one/run.json" ]; then ok "prune drops entries older than 30 days and unlisted folders"; else fail "prune by age rc=$RC $(cat "$INDEX") runs=$(runs) err=$ERR"; fi
before="$(snapshot)"
prune "2027-01-01T10:00:00Z"
if [ "$RC" -eq 0 ] && [ "$(snapshot)" = "$before" ]; then ok "a second prune changes nothing"; else fail "second prune changed something"; fi
echo '{not json' >"$INDEX"
before="$(snapshot)"
prune "2027-03-01T10:00:00Z"
if [ "$RC" -eq 0 ] && [ "$(snapshot)" = "$before" ] && grep -q 'nothing pruned' <<<"$ERR"; then ok "prune with a corrupt list deletes nothing"; else fail "prune of a corrupt list rc=$RC err=$ERR"; fi
OUT="$(IZI_ROOT="$ROOT" bash "$SCRIPT" --prune extra 2>/dev/null)"
RC=$?
if [ "$RC" -eq 2 ] && [ "$(snapshot)" = "$before" ]; then ok "prune with an argument exits 2"; else fail "prune with an argument rc=$RC"; fi

fi

# 8. Refusals exit 2 and change nothing.
ROOT="$T/root-refuse"
mkdir -p "$ROOT"
S="$ROOT/www/screenshots"
INDEX="$S/index.json"
pub base/ref
before="$(snapshot)"
good="$(mkpage good)"
nojson="$(mkpage nojson)"
rm "$nojson/run.json"
noindexhtml="$(mkpage noindexhtml)"
rm "$noindexhtml/index.html"
badjson="$(mkpage badjson)"
echo '[1]' >"$badjson/run.json"
refused() {
  local what="$1"
  shift
  publish "$@"
  if [ "$RC" -eq 2 ] && [ -z "$OUT" ] && [ "$(snapshot)" = "$before" ]; then ok "refused: $what"; else fail "$what rc=$RC out='$OUT' err='$ERR'"; fi
}
refused "ref ../x" '../x' "$SHA" https://example.invalid/r "$good"
refused "ref with a leading dot" '.x' "$SHA" https://example.invalid/r "$good"
refused "empty ref" '' "$SHA" https://example.invalid/r "$good"
refused "39-character sha" ok/ref "${SHA:0:39}" https://example.invalid/r "$good"
refused "non-hex sha" ok/ref "${SHA:0:39}g" https://example.invalid/r "$good"
refused "page without run.json" ok/ref "$SHA" https://example.invalid/r "$nojson"
refused "page without index.html" ok/ref "$SHA" https://example.invalid/r "$noindexhtml"
refused "run.json of the wrong shape" ok/ref "$SHA" https://example.invalid/r "$badjson"
refused "missing page folder" ok/ref "$SHA" https://example.invalid/r "$T/nope"
refused "http:// run url" ok/ref "$SHA" http://example.invalid/r "$good"
refused "empty run url" ok/ref "$SHA" '' "$good"
if [ -d "$good" ]; then ok "refused calls keep the page folder"; else fail "page folder gone"; fi
OUT="$(IZI_ROOT="$ROOT" bash "$SCRIPT" 2>/dev/null)"
RC=$?
if [ "$RC" -eq 2 ]; then ok "no arguments exits 2"; else fail "no args rc=$RC"; fi

# 9. No temp files left behind.
if [ -z "$(find "$T" \( -name '.tmp*' -o -name '.link*' \) 2>/dev/null)" ]; then ok "no temp files"; else fail "temp files: $(find "$T" -name '.tmp*' -o -name '.link*')"; fi

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
