#!/usr/bin/env bash
# Usage: clean-host.sh
# The weekly cleanup of what Screenshots runs leave on the host (.github/workflows/screenshots-cleanup.yml,
# which never runs beside a Screenshots run). Four parts; each runs even when another failed. Exits 0, or 1
# with one line per failed part; 2 on an argument.
#   1. Pages: publish-page.sh --prune, the publish retention (30 days, 20 branches) with no new page.
#   2. The npm cache, $IZI_ROOT/screenshots/cache/npm. Branch code writes it, so: never when the path is a
#      link; the owner gets rwx back on its folders first (as run-in-container.sh does); then every link in
#      it is deleted (the link itself, never followed; npm keeps none there, and a link's access time changes
#      whenever anything resolves it, so its age means nothing), then other files neither read nor changed
#      for NPM_CACHE_MAX_AGE_DAYS, then empty folders; if it is still over NPM_CACHE_MAX_KB it is removed whole with clean-work.sh (the
#      next export fills it again). find and du never leave its file system.
#   3. The Expo Go cache, $IZI_ROOT/screenshots/cache/expo-go (written by fetch-expo-go.mjs, which sets a client's
#      modification time whenever it is used). Never when the path is a link. Only the folder's own entries are
#      looked at, never below and never through a link: every *.part file (a download) older than an hour goes
#      (a younger one may belong to a running fetch); of the regular files named Expo-Go-<n>.<n>.<n>.apk the two
#      with the newest modification time stay and the rest go; a link named like a client goes, the link itself.
#      Anything else stays.
#   4. Images: only those whose repository is izi-crawler-screenshots, izi-crawler-screenshots-android or
#      mcr.microsoft.com/playwright, as `docker image ls` names them. Every tag of the two screenshots images but
#      :local goes, and every Playwright image but the base the Dockerfile beside this script names (if that
#      line cannot be read, nothing is removed). `ubuntu`, the Android image's base, is never touched: other
#      workloads here may use it. An image a container uses, running or stopped, is kept. Never forced, never a
#      prune: this host runs other Docker workloads. Untagged screenshots images are pruned by the Screenshots
#      workflow.
# Env: IZI_ROOT (default /srv/izi-crawler), IZI_DOCKER (tests), IZI_NOW (tests, passed on to publish-page.sh),
# IZI_NPM_CACHE_MAX_KB and IZI_SCREENSHOTS_DOCKERFILE (tests only).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=../scripts/lib.sh
. "$SCRIPT_DIR/../scripts/lib.sh"

DOCKER="${IZI_DOCKER:-docker}"
DOCKERFILE="${IZI_SCREENSHOTS_DOCKERFILE:-$SCRIPT_DIR/Dockerfile}"
NPM_CACHE_MAX_AGE_DAYS=30
NPM_CACHE_MAX_KB="${IZI_NPM_CACHE_MAX_KB:-$((2 * 1024 * 1024))}" # 2 GiB
SCREENSHOTS_REPO=izi-crawler-screenshots
SCREENSHOTS_TAG=local
ANDROID_REPO=izi-crawler-screenshots-android
EXPO_GO_KEEP=2
EXPO_GO_PART_MAX_AGE_MINUTES=60
PLAYWRIGHT_REPO=mcr.microsoft.com/playwright

if [ "$#" -ne 0 ]; then
  echo "usage: clean-host.sh" >&2
  exit 2
fi

TAB=$'\t'
failed=()

# 1. Pages.
if ! "$SCRIPT_DIR/publish-page.sh" --prune; then
  failed+=("pages: publish-page.sh --prune failed")
fi

# 2. The npm cache.
clean_npm_cache() {
  local cache="$IZI_ROOT/screenshots/cache/npm" minutes size_kb
  if [ -L "$cache" ]; then
    failed+=("npm cache: $cache is a link; not touched (remove the link)")
    return 0
  fi
  if [ ! -e "$cache" ]; then
    log "npm cache: none"
    return 0
  fi
  if [ ! -d "$cache" ]; then
    failed+=("npm cache: $cache is not a folder; not touched")
    return 0
  fi
  chmod -R u+rwX -- "$cache" 2>/dev/null || true
  minutes=$((NPM_CACHE_MAX_AGE_DAYS * 24 * 60))
  if ! find "$cache" -xdev -mindepth 1 -type l -delete; then
    failed+=("npm cache: could not delete every link")
  fi
  if ! find "$cache" -xdev -mindepth 1 ! -type d ! -type l -mmin "+$minutes" -amin "+$minutes" -delete; then
    failed+=("npm cache: could not delete every old file")
  fi
  if ! find "$cache" -xdev -mindepth 1 -type d -empty -delete; then
    failed+=("npm cache: could not delete every empty folder")
  fi
  if ! size_kb="$(du -skx -- "$cache" | cut -f1)" || ! [[ "$size_kb" =~ ^[0-9]+$ ]]; then
    failed+=("npm cache: could not measure it")
    return 0
  fi
  if [ "$size_kb" -gt "$NPM_CACHE_MAX_KB" ]; then
    log "npm cache: ${size_kb} KiB is over ${NPM_CACHE_MAX_KB} KiB; removing it whole"
    "$SCRIPT_DIR/clean-work.sh" "$cache" || failed+=("npm cache: could not remove it")
  else
    log "npm cache: ${size_kb} KiB kept"
  fi
}
clean_npm_cache

# 3. The Expo Go cache.
clean_expo_go_cache() {
  local cache="$IZI_ROOT/screenshots/cache/expo-go" kind name kept=0 removed=0
  if [ -L "$cache" ]; then
    failed+=("expo go cache: $cache is a link; not touched (remove the link)")
    return 0
  fi
  if [ ! -e "$cache" ]; then
    log "expo go cache: none"
    return 0
  fi
  if [ ! -d "$cache" ]; then
    failed+=("expo go cache: $cache is not a folder; not touched")
    return 0
  fi
  # find's NUL-separated records go through a temp file so that a failing find is seen (a process substitution
  # would hide it). A failed listing is a failure of this part and nothing is deleted from it.
  local list entry rest
  local -a parts entries
  list="$(mktemp)"
  # Leftover downloads: regular files only, so a link is never followed.
  if find "$cache" -xdev -mindepth 1 -maxdepth 1 -type f -name '*.part' -mmin "+$EXPO_GO_PART_MAX_AGE_MINUTES" -print0 >"$list"; then
    mapfile -d '' -t parts <"$list"
    for name in "${parts[@]}"; do
      if rm -f -- "$name"; then
        removed=$((removed + 1))
      else
        failed+=("expo go cache: could not delete $name")
      fi
    done
  else
    failed+=("expo go cache: could not list the old downloads")
  fi
  # Clients and links named like one, newest first. `-printf` gives the type letter and the modification time of
  # the entry itself, so a link is judged as a link. A record is split by parameter expansion, not `read`, so a
  # name with a newline in it is judged whole (and fails the strict pattern).
  if find "$cache" -xdev -mindepth 1 -maxdepth 1 \( -type f -o -type l \) -name 'Expo-Go-*.apk' -printf '%y\t%T@\t%f\0' |
    LC_ALL=C sort -z -t "$TAB" -k2,2nr >"$list"; then
    mapfile -d '' -t entries <"$list"
    for entry in "${entries[@]}"; do
      kind="${entry%%"$TAB"*}"
      rest="${entry#*"$TAB"}"
      name="${rest#*"$TAB"}"
      [[ "$name" =~ ^Expo-Go-[0-9]+\.[0-9]+\.[0-9]+\.apk$ ]] || continue
      if [ "$kind" = f ] && [ "$kept" -lt "$EXPO_GO_KEEP" ]; then
        kept=$((kept + 1))
        continue
      fi
      if rm -f -- "${cache:?}/$name"; then
        removed=$((removed + 1))
      else
        failed+=("expo go cache: could not delete $name")
      fi
    done
  else
    failed+=("expo go cache: could not list the clients")
  fi
  rm -f -- "$list"
  log "expo go cache: kept $kept, removed $removed"
}
clean_expo_go_cache

# 4. Images.
clean_images() {
  local base line repo tag digest ref
  local -a lines
  mapfile -t lines < <(sed -n 's/^ARG PLAYWRIGHT_IMAGE=//p' "$DOCKERFILE" 2>/dev/null)
  base="${lines[0]:-}"
  if [ "${#lines[@]}" -ne 1 ] || ! [[ "$base" =~ ^mcr\.microsoft\.com/playwright:[A-Za-z0-9._-]+$ ]]; then
    failed+=("images: cannot read the one Playwright base (ARG PLAYWRIGHT_IMAGE) in $DOCKERFILE; no image removed")
    return 0
  fi
  if ! line="$("$DOCKER" image ls --digests --format '{{.Repository}}{{"\t"}}{{.Tag}}{{"\t"}}{{.Digest}}')"; then
    failed+=("images: docker image ls failed")
    return 0
  fi
  while IFS=$'\t' read -r repo tag digest; do
    case "$repo" in "$SCREENSHOTS_REPO" | "$ANDROID_REPO" | "$PLAYWRIGHT_REPO") ;; *) continue ;; esac
    if [ "$tag" != "<none>" ]; then
      ref="$repo:$tag"
    elif [[ "$digest" =~ ^sha256:[0-9a-f]+$ ]]; then
      ref="$repo@$digest"
    else
      continue
    fi
    [ "$ref" != "$SCREENSHOTS_REPO:$SCREENSHOTS_TAG" ] && [ "$ref" != "$ANDROID_REPO:$SCREENSHOTS_TAG" ] && [ "$ref" != "$base" ] || continue
    if [ -n "$("$DOCKER" ps -a -q --filter "ancestor=$ref")" ]; then
      log "images: $ref kept, in use by a container"
      continue
    fi
    if "$DOCKER" image rm "$ref" >/dev/null; then
      log "images: removed $ref"
    else
      failed+=("images: could not remove $ref")
    fi
  done <<<"$line"
}
clean_images

if [ "${#failed[@]}" -ne 0 ]; then
  printf 'error: %s\n' "${failed[@]}" >&2
  exit 1
fi
log "cleanup done"
