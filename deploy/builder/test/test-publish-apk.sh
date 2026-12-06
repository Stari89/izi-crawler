#!/usr/bin/env bash
# Tests deploy/builder/publish-apk.sh against a temp IZI_ROOT with fake APK files. Works in Git Bash and on Linux.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../publish-apk.sh"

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

ROOT="$T/root"
LIST="$ROOT/www/status/builds.json"
mkdir -p "$ROOT"

# mkapk <name> <bytes>: a fake APK of that size under $T/in.
mkapk() {
  mkdir -p "$T/in"
  head -c "$2" /dev/zero >"$T/in/$1"
  echo "$T/in/$1"
}

# publish <profile> <version> <code> <apk>: sets ERR, RC.
publish() {
  IZI_ROOT="$ROOT" bash "$SCRIPT" "$@" >/dev/null 2>"$T/err"
  RC=$?
  ERR="$(cat "$T/err")"
}

# snapshot: listing of the tree plus file contents, to prove a refused call changed nothing.
snapshot() { (cd "$ROOT" 2>/dev/null && find . -type f | sort | xargs -r cksum 2>/dev/null); }

mode_of() { stat -c %a "$1"; }
is_mingw() { case "$(uname -s)" in MINGW* | MSYS*) return 0 ;; *) return 1 ;; esac; }

jqs() { jq -r "$1" "$LIST"; }

# 1. First publish.
apk="$(mkapk a.apk 100)"
publish staging 0.1.0 1 "$apk"
f="$ROOT/www/apk/staging/izi-crawler-staging-0.1.0-b1.apk"
if [ "$RC" -eq 0 ] && [ -f "$f" ] && [ ! -e "$apk" ] && [ "$(wc -c <"$f")" -eq 100 ]; then ok "first publish moves the APK"; else fail "first publish rc=$RC err='$ERR'"; fi
if [ "$(jqs 'length')" = 1 ] &&
  [ "$(jqs '.[0] | [.profile, .version, .versionCode, .file, .size] | @tsv')" = "$(printf 'staging\t0.1.0\t1\tapk/staging/izi-crawler-staging-0.1.0-b1.apk\t100')" ] &&
  [[ "$(jqs '.[0].builtAt')" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]]; then ok "first entry fields"; else fail "first entry: $(cat "$LIST")"; fi
if [ "$(jqs '.[0].versionCode | type')" = number ] && [ "$(jqs '.[0].size | type')" = number ]; then ok "numbers are numbers"; else fail "number types"; fi
if is_mingw; then
  ok "mode assertions skipped (MINGW)"
elif [ "$(mode_of "$f")" = 644 ] && [ "$(mode_of "$LIST")" = 644 ]; then ok "modes 644"; else fail "modes $(mode_of "$f") $(mode_of "$LIST")"; fi

# 2. Second profile leaves the first alone.
apk="$(mkapk b.apk 200)"
publish beta 0.1.0 2 "$apk"
if [ "$RC" -eq 0 ] && [ "$(jqs 'length')" = 2 ] && [ "$(jqs '.[0].profile')" = beta ] && [ "$(jqs '.[1].profile')" = staging ] &&
  [ -f "$f" ] && [ -f "$ROOT/www/apk/beta/izi-crawler-beta-0.1.0-b2.apk" ]; then ok "second profile added, newest first"; else fail "second profile: $(cat "$LIST") $ERR"; fi

# 3. A new build of the same version is a separate entry and file (the build number is in the name).
apk="$(mkapk c.apk 300)"
publish staging 0.1.0 3 "$apk"
f3="$ROOT/www/apk/staging/izi-crawler-staging-0.1.0-b3.apk"
if [ "$RC" -eq 0 ] && [ "$(jqs 'length')" = 3 ] && [ "$(jqs '[.[] | select(.profile=="staging")] | length')" = 2 ] &&
  [ "$(jqs '.[0].file')" = apk/staging/izi-crawler-staging-0.1.0-b3.apk ] && [ "$(wc -c <"$f3")" -eq 300 ] &&
  [ "$(wc -c <"$f")" -eq 100 ]; then ok "rebuild of a version is a new entry"; else fail "rebuild: $(cat "$LIST") $ERR"; fi

# A re-run of the same build (same version and code) replaces its entry and file.
apk="$(mkapk d.apk 400)"
publish staging 0.1.0 3 "$apk"
if [ "$RC" -eq 0 ] && [ "$(jqs 'length')" = 3 ] && [ "$(jqs '[.[] | select(.versionCode==3)] | length')" = 1 ] &&
  [ "$(jqs '.[0].size')" = 400 ] && [ "$(wc -c <"$f3")" -eq 400 ]; then ok "re-run replaces"; else fail "re-run: $(cat "$LIST") $ERR"; fi

# 4. Retention: 12 publishes leave 10 entries and 10 files, the 2 oldest gone. Order is by position, so
# builds published within one second still sort newest first.
rm -rf "$ROOT" "$T/in"
mkdir -p "$ROOT"
for i in $(seq 1 12); do
  publish staging "1.0.$i" "$i" "$(mkapk "r$i.apk" "$((i + 10))")"
  [ "$RC" -eq 0 ] || fail "retention publish $i rc=$RC err='$ERR'"
done
files="$(ls "$ROOT/www/apk/staging")"
if [ "$(jqs 'length')" = 10 ] && [ "$(echo "$files" | wc -l)" -eq 10 ] &&
  [ "$(jqs '.[0].version')" = 1.0.12 ] && [ "$(jqs '.[9].version')" = 1.0.3 ] &&
  [ ! -e "$ROOT/www/apk/staging/izi-crawler-staging-1.0.1-b1.apk" ] && [ ! -e "$ROOT/www/apk/staging/izi-crawler-staging-1.0.2-b2.apk" ]; then
  ok "retention keeps newest 10"
else fail "retention: $(jqs '[.[].version] | join(",")') files: $files"; fi

# Orphans (.apk with no entry) are deleted; other files stay. Other profiles are not touched by retention.
touch "$ROOT/www/apk/staging/izi-crawler-staging-9.9.9.apk" "$ROOT/www/apk/staging/notes.txt"
publish beta 1.0.0 1 "$(mkapk o.apk 5)"
if [ -e "$ROOT/www/apk/staging/izi-crawler-staging-9.9.9.apk" ] && [ "$(jqs 'length')" = 11 ]; then ok "other profile does not clean this one"; else fail "cross-profile cleanup"; fi
publish staging 1.0.13 13 "$(mkapk o2.apk 5)"
if [ ! -e "$ROOT/www/apk/staging/izi-crawler-staging-9.9.9.apk" ] && [ -e "$ROOT/www/apk/staging/notes.txt" ] &&
  [ "$(jqs '[.[] | select(.profile=="staging")] | length')" = 10 ] && [ "$(jqs '[.[] | select(.profile=="beta")] | length')" = 1 ]; then ok "orphan apk removed"; else fail "orphans: $(ls "$ROOT/www/apk/staging")"; fi

# 5. Corrupt, empty and non-array lists start over with a warning.
for bad in 'not json' '' '{"a":1}'; do
  printf '%s' "$bad" >"$LIST"
  mkdir -p "$ROOT/www/apk/beta"
  touch "$ROOT/www/apk/beta/izi-crawler-beta-0.0.9.apk"
  publish beta 0.2.0 5 "$(mkapk x.apk 7)"
  if [ "$RC" -eq 0 ] && [ "$(jqs 'length')" = 1 ] && [[ "$ERR" =~ warning ]] &&
    [ -e "$ROOT/www/apk/beta/izi-crawler-beta-0.0.9.apk" ]; then ok "bad list '$bad' starts over, old APK kept"; else fail "bad list '$bad': rc=$RC err='$ERR'"; fi
done

rm "$LIST"
publish beta 0.2.1 6 "$(mkapk y.apk 7)"
if [ "$RC" -eq 0 ] && [ "$(jqs 'length')" = 1 ] && [[ "$ERR" =~ "no builds list yet" ]] &&
  [ -e "$ROOT/www/apk/beta/izi-crawler-beta-0.0.9.apk" ]; then ok "missing list starts over"; else fail "missing list rc=$RC"; fi

# Malformed entries (not an object, or no string file/profile) are dropped with a warning; valid ones stay
# and the orphan sweep still runs.
jq -c '. + ["junk", 3, {"profile": "beta"}, {"file": 1, "profile": "beta"}, {"file": "apk/beta/x.apk", "profile": null}]' "$LIST" >"$T/l"
mv "$T/l" "$LIST"
touch "$ROOT/www/apk/beta/izi-crawler-beta-0.0.8.apk"
publish beta 0.2.2 8 "$(mkapk m.apk 7)"
if [ "$RC" -eq 0 ] && [[ "$ERR" =~ "dropped 5 malformed" ]] && [ "$(jqs 'length')" = 2 ] &&
  [ "$(jqs '[.[].version] | join(",")')" = "0.2.2,0.2.1" ] &&
  [ ! -e "$ROOT/www/apk/beta/izi-crawler-beta-0.0.8.apk" ]; then ok "malformed entries dropped, sweep runs"; else fail "malformed: rc=$RC err='$ERR' list=$(cat "$LIST")"; fi

# 6. Invalid arguments: exit 2, nothing changed.
: >"$T/empty.apk"
good="$(mkapk g.apk 9)"
before="$(snapshot)"
refused() { # <label> <args...>
  local label="$1"
  shift
  publish "$@"
  if [ "$RC" -eq 2 ] && [ "$(snapshot)" = "$before" ]; then ok "refused: $label"; else fail "refused $label: rc=$RC err='$ERR'"; fi
}
refused "bad profile" prod 0.1.0 1 "$good"
refused "v prefix" staging v0.1.1 1 "$good"
refused "short version" staging 0.1 1 "$good"
refused "code 0" staging 0.1.1 0 "$good"
refused "code too big" staging 0.1.1 2100000001 "$good"
refused "code text" staging 0.1.1 x1 "$good"
refused "empty apk" staging 0.1.1 1 "$T/empty.apk"
refused "missing apk" staging 0.1.1 1 "$T/in/nope.apk"
refused "no args"
refused "path in version" staging 0.1.1-1-gzz 1 "$good"
if [ -e "$good" ]; then ok "refused call keeps the input APK"; else fail "input APK gone"; fi

# Describe-style version is accepted.
publish staging 0.1.1-2-g1a2b3c4 7 "$good"
if [ "$RC" -eq 0 ] && [ -f "$ROOT/www/apk/staging/izi-crawler-staging-0.1.1-2-g1a2b3c4-b7.apk" ]; then ok "describe version accepted"; else fail "describe version rc=$RC err='$ERR'"; fi

# 7. No temp files left behind.
if [ -z "$(find "$ROOT" -name '*.tmp*' -o -name '.tmp*')" ]; then ok "no temp files"; else fail "temp files: $(find "$ROOT" -name '*tmp*')"; fi

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failed"
  exit 1
fi
echo "all passed"
