#!/usr/bin/env bash
# Usage: publish-page.sh <page-dir> <ref> <sha> <run-url>
#        publish-page.sh --prune
# Moves a page folder built by build-page.mjs into the static site, keeps www/screenshots/index.json (the
# list of branches) and applies the retention. Prints the page's path below the site root, for example
# 'screenshots/feature-add-chat/', on stdout. With --prune (the weekly cleanup, clean-host.sh) it publishes
# nothing: it applies the retention to the list as it is and prints nothing on stdout; a missing or invalid
# list changes nothing. Env: IZI_ROOT, IZI_NOW (a fixed "now" for tests, as YYYY-MM-DDTHH:MM:SSZ).
#
# Retention: an entry older than MAX_AGE_DAYS goes, then only the KEEP newest stay, then every link and run
# folder that no entry names is deleted.
#
# Layout under $IZI_ROOT/www/screenshots/:
#   .runs/<name>-<timestamp>/   the page folders; never linked to directly
#   <name>                      a symlink to .runs/<folder>, swapped atomically (a reader never sees half a page)
#   index.json, index.html      the list and the page that shows it
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$SCRIPT_DIR/lib.sh"

MAX_AGE_DAYS=30
KEEP=20

die() {
  echo "error: $*" >&2
  exit 2
}

mode=publish
if [ "${1:-}" = --prune ]; then
  mode=prune
  [ "$#" -eq 1 ] || die "usage: publish-page.sh --prune"
fi
page="${1:-}"
ref="${2:-}"
sha="${3:-}"
run_url="${4:-}"

# Validate everything before changing anything.
command -v jq >/dev/null 2>&1 || die "jq is required"
if [ "$mode" = publish ]; then
  [ -d "$page" ] && [ -f "$page/run.json" ] && [ -f "$page/index.html" ] || die "page folder '$page' needs run.json and index.html"
  jq -e '(.screens | type) == "array" and (.passes | type) == "array"' <"$page/run.json" >/dev/null 2>&1 ||
    die "run.json is not a run (no screens and passes arrays)"
  valid_ref_name "$ref" || die "'$ref' is not a valid branch or tag name"
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "sha must be 40 lowercase hex characters, got '$sha'"
  [[ "$run_url" == https://* ]] || die "run url must start with https://, got '$run_url'"
fi
now="${IZI_NOW:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
[[ "$now" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || die "IZI_NOW must be YYYY-MM-DDTHH:MM:SSZ, got '$now'"
[ -n "${IZI_ROOT:-}" ] || die "IZI_ROOT is not set"

site="$IZI_ROOT/www/screenshots"
runs="$site/.runs"
list="$site/index.json"

# Entries that would break the sweep (no string ref, name, publishedAt, or an unsafe name) are dropped.
valid='type == "object" and (.ref | type) == "string" and (.name | type) == "string"
  and (.name | test("^[a-z0-9_][a-z0-9._-]*$")) and (.name != "index.json") and (.name != "index.html")
  and (.publishedAt | type) == "string"'
# The retention, as a jq filter on a list that is newest first (needs --arg now).
retention="map(select((try (((\$now | fromdateiso8601) - (.publishedAt | fromdateiso8601)) <= $MAX_AGE_DAYS * 86400) catch false))) | .[:$KEEP]"

tmp_files=()
cleanup() { rm -rf ${tmp_files[@]+"${tmp_files[@]}"}; }
trap cleanup EXIT

# write_list <json>: replaces index.json in one step, mode 644.
write_list() {
  local tmp_list
  tmp_list="$(mktemp "$site/.tmp.XXXXXX")"
  tmp_files+=("$tmp_list")
  printf '%s\n' "$1" >"$tmp_list"
  chmod 644 "$tmp_list"
  mv -f "$tmp_list" "$list"
}

# sweep <json>: once the list no longer names them, removes the links of dropped entries, then every run
# folder and link that no entry of <json> names (the previous run of a name, retention, leftovers).
sweep() {
  local names named_runs="" listed target entry_path base run_path
  names="$(jq -r '.[].name' <<<"$1")" || {
    log "could not read the list; nothing cleaned up"
    return 1
  }
  while IFS= read -r listed; do
    [ -n "$listed" ] || continue
    target="$(readlink "$site/$listed" 2>/dev/null || true)"
    named_runs+="${target#.runs/}"$'\n'
  done <<<"$names"
  for entry_path in "$site"/* "$site"/.[!.]*; do
    [ -L "$entry_path" ] || continue
    base="$(basename "$entry_path")"
    case "$base" in .*) continue ;; esac
    grep -qxF -- "$base" <<<"$names" || rm -f "$entry_path"
  done
  for run_path in "$runs"/* "$runs"/.[!.]*; do
    [ -d "$run_path" ] && [ ! -L "$run_path" ] || continue
    grep -qxF -- "$(basename "$run_path")" <<<"$named_runs" || rm -rf "$run_path"
  done
}

if [ "$mode" = prune ]; then
  # Never starts the list over: without a valid list every page on disk would look unlisted.
  if [ ! -d "$site" ]; then
    log "nothing published yet; nothing pruned"
    exit 0
  fi
  if [ ! -f "$list" ] || ! jq -e 'type == "array"' <"$list" >/dev/null 2>&1; then
    log "warning: $list is missing or not a JSON array; nothing pruned"
    exit 0
  fi
  before="$(jq -c . <"$list")"
  kept="$(jq -c --arg now "$now" "map(select($valid)) | $retention" <<<"$before")" || kept=""
  if [ -z "$kept" ]; then
    log "could not build the pruned list; nothing pruned"
    exit 1
  fi
  if [ "$kept" != "$before" ]; then write_list "$kept"; fi
  sweep "$kept" || exit 1
  log "pruned the screenshots list: $(jq length <<<"$kept") of $(jq length <<<"$before") entries kept"
  exit 0
fi

# The folder name is always this slug, never the raw ref: valid_ref_name lets '.' path components through
# ('a/./b', 'a/.x'), and the slug turns every '/' into '-', so the name is one segment with no leading dot.
slug="$(printf '%s' "$ref" | tr '[:upper:]' '[:lower:]' | sed -e 's/[^a-z0-9._-][^a-z0-9._-]*/-/g' -e 's/^[-.]*//' -e 's/[-.]*$//' | cut -c1-80 |
  sed -e 's/[-.]*$//')"
[ -n "$slug" ] || slug=x
suffix="$(printf '%s' "$ref" | sha1sum | cut -c1-6)"

mkdir -p "$runs"

# A missing, empty or corrupt list starts over; it never fails the publish or gets blanked by a jq error.
previous='[]'
reset=0
if [ ! -f "$list" ]; then
  log "no screenshots list yet; starting a new one"
  reset=1
elif jq -e 'type == "array"' <"$list" >/dev/null 2>&1; then
  previous="$(jq -c "map(select($valid))" <"$list")"
  dropped="$(jq "map(select(($valid) | not)) | length" <"$list")"
  if [ "$dropped" != 0 ]; then
    log "warning: dropped $dropped malformed entries from $list"
  fi
else
  log "warning: $list is empty or not a JSON array; starting a new list"
  reset=1
fi

# Another ref already has this name, or the name is a file the site keeps here: add the ref's hash.
name="$slug"
taken="$(jq -r --arg n "$slug" --arg r "$ref" 'map(select(.name == $n and .ref != $r)) | length' <<<"$previous")"
if [ "$taken" != 0 ] || [ "$slug" = index.json ] || [ "$slug" = index.html ]; then
  name="$slug-$suffix"
fi

counts="$(jq -c '
  (.screens | length) as $s | (.passes | length) as $p
  | ([(.shots // {}) | .[]? | .[]? | select(type == "object" and has("file"))] | length) as $shots
  | {screens: $s, passes: $p, shots: $shots, missing: ($s * $p - $shots)}' <"$page/run.json")"
entry="$(jq -cn --arg ref "$ref" --arg name "$name" --arg sha "$sha" --arg at "$now" --arg url "$run_url" --argjson c "$counts" \
  '{ref: $ref, name: $name, sha: $sha, publishedAt: $at, runUrl: $url} + $c')"

# The new list: this entry first, no other entry of this name or ref, then (unless the list was reset) the retention.
keep="$retention"
if [ "$reset" = 1 ]; then keep='.'; fi
new_list="$(jq -c --argjson entry "$entry" --arg now "$now" "[\$entry] + map(select(.name != \$entry.name and .ref != \$entry.ref)) | $keep" <<<"$previous")" || new_list=""
if [ -z "$new_list" ]; then
  log "could not build the new list"
  exit 1
fi

# Move the page in. Files 644, folders 755; the run folder is unique even for two publishes in one second.
stamp="${now//[-:]/}"
run_name="$name-$stamp"
n=1
while [ -e "$runs/$run_name" ]; do
  n=$((n + 1))
  run_name="$name-$stamp-$n"
done
mv "$page" "$runs/$run_name"
find "$runs/$run_name" -type d -exec chmod 755 {} +
find "$runs/$run_name" -type f -exec chmod 644 {} +

# Swap the link: create it under a temporary name, then rename it over the old one (mv -T), which is atomic.
tmp_link="$site/.link.$$"
tmp_files+=("$tmp_link")
rm -f "$tmp_link"
ln -s ".runs/$run_name" "$tmp_link"
mv -T "$tmp_link" "$site/$name"

write_list "$new_list"

tmp_html="$(mktemp "$site/.tmp.XXXXXX")"
tmp_files+=("$tmp_html")
cp "$SCRIPT_DIR/page/branches.html" "$tmp_html"
chmod 644 "$tmp_html"
mv -f "$tmp_html" "$site/index.html"

# A reset list skips the sweep: with no list, every page on disk would look unlisted.
if [ "$reset" = 1 ]; then
  log "screenshots list was reset; skipping the cleanup of unlisted pages this run"
else
  sweep "$new_list" || exit 1
fi

log "published $ref as $name ($(jq -r '"\(.shots) shots, \(.missing) missing"' <<<"$counts"))"
printf 'screenshots/%s/\n' "$name"
