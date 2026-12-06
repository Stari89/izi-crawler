#!/usr/bin/env bash
# Usage: publish-apk.sh <staging|beta> <version-name> <version-code> <apk-path>
# Moves a built APK into the static site (www/apk/<profile>/) and rewrites www/status/builds.json, the
# list the status page reads: newest first, 10 per profile. Env: IZI_ROOT.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

KEEP=10

profile="${1:-}"
version="${2:-}"
code="${3:-}"
apk="${4:-}"

# Validate everything before changing anything. The version goes into a file name, so it must match strictly.
die() {
  echo "error: $*" >&2
  exit 2
}
case "$profile" in staging | beta) ;; *) die "profile must be 'staging' or 'beta', got '$profile'" ;; esac
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9]+-g[0-9a-f]+)?$ ]] || die "version must be X.Y.Z or X.Y.Z-N-g<hex>, got '$version'"
[[ "$code" =~ ^[1-9][0-9]{0,9}$ ]] && [ "$code" -le 2100000000 ] || die "version code must be an integer from 1 to 2100000000, got '$code'"
[ -f "$apk" ] && [ -s "$apk" ] || die "APK '$apk' does not exist or is empty"
command -v jq >/dev/null 2>&1 || die "jq is required"

apk_dir="$IZI_ROOT/www/apk/$profile"
status_dir="$IZI_ROOT/www/status"
list="$status_dir/builds.json"
# The build number (version code) is in the name, so two builds of one commit are separate files.
name="izi-crawler-$profile-$version-b$code.apk"
mkdir -p "$apk_dir" "$status_dir"

tmp_files=()
cleanup() { rm -f ${tmp_files[@]+"${tmp_files[@]}"}; }
trap cleanup EXIT

# Temp file next to the target, then mv: Caddy never serves a half-written file. The temp name does not
# end in .apk, so the orphan sweep below cannot mistake it for a build.
tmp_apk="$(mktemp "$apk_dir/.tmp.XXXXXX")"
tmp_files+=("$tmp_apk")
mv -f "$apk" "$tmp_apk"
chmod 644 "$tmp_apk"
size="$(wc -c <"$tmp_apk" | tr -d ' ')"
mv -f "$tmp_apk" "$apk_dir/$name"

# A missing, empty or corrupt list starts over; it never fails the publish or gets blanked by a jq error.
# A reset skips the orphan sweep below: with no list, every APK on disk would look orphaned.
previous='[]'
reset=0
if [ ! -f "$list" ]; then
  log "no builds list yet; starting a new one"
  reset=1
elif jq -e 'type == "array"' <"$list" >/dev/null 2>&1; then
  # A hand-edited entry without a string file and profile would break the sweep on every run: drop it.
  valid='type == "object" and (.file | type) == "string" and (.profile | type) == "string"'
  previous="$(jq -c "map(select($valid))" <"$list")"
  dropped="$(jq "map(select(($valid) | not)) | length" <"$list")"
  if [ "$dropped" != 0 ]; then
    log "warning: dropped $dropped malformed entries from $list"
  fi
else
  log "warning: $list is empty or not a JSON array; starting a new list"
  reset=1
fi
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# Prepend the new entry (the same file, i.e. a re-run of one build, is replaced), then keep the first $KEEP of this profile.
# Order is by array position, not builtAt, so builds within one second still sort correctly.
new_list="$(printf '%s\n' "$previous" |
  jq --arg profile "$profile" --arg version "$version" --argjson code "$code" --arg at "$now" \
    --arg file "apk/$profile/$name" --argjson size "$size" --argjson keep "$KEEP" '
    [{profile: $profile, version: $version, versionCode: $code, builtAt: $at, file: $file, size: $size}]
    + map(select(type == "object" and (.file == $file | not)))
    | reduce .[] as $e ({n: 0, out: []};
        if $e.profile == $profile then
          (if .n < $keep then .out += [$e] else . end) | .n += 1
        else .out += [$e] end)
    | .out')" || new_list=""
if [ -z "$new_list" ]; then
  log "could not update $list"
  exit 1
fi

tmp_list="$(mktemp "$status_dir/.tmp.XXXXXX")"
tmp_files+=("$tmp_list")
printf '%s\n' "$new_list" >"$tmp_list"
chmod 644 "$tmp_list"
mv -f "$tmp_list" "$list"

# Only after the list no longer names them: delete this profile's .apk files that no entry names
# (dropped by retention, or left behind by anything else). The named set comes from one jq call; if it
# fails nothing is deleted.
if [ "$reset" = 1 ]; then
  log "builds list was reset; skipping the cleanup of unlisted APKs this run"
else
  named="$(jq -r --arg p "apk/$profile/" '.[] | select(.file | startswith($p)) | .file | ltrimstr($p)' <<<"$new_list")" || {
    log "could not read the list; nothing cleaned up"
    exit 1
  }
  for f in "$apk_dir"/*.apk; do
    [ -e "$f" ] || continue
    grep -qxF -- "$(basename "$f")" <<<"$named" || rm -f "$f"
  done
fi

log "published $name ($size bytes)"
